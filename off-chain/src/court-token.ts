import {
  type BuiltTx,
  type IFetcher,
  mConStr0,
  mint,
  output,
  resolveScriptHash,
  spend,
  type TxBuilder,
  applyParamsToScript,
} from "@meshsdk/core";

import { findValidator, requireBlueprint } from "./blueprint.js";
import { type Payer } from "./context.js";
import { type OutRef, outRefData, type Script } from "./scripts.js";

// The court token of a test deployment. Its whole supply is minted once, in
// the transaction that spends a chosen output, to the wallet that runs the
// claim pool; from there each new wallet claims a fixed amount, once. A real
// deployment uses a token its own community already holds instead.

/** The token's name, "tCOURT", in hex. */
export const COURT_TOKEN_NAME = "74434f555254";

/** What one wallet may claim: a dispute position and a vote position. */
export const CLAIM_DISPUTE = 100n;
export const CLAIM_VOTE = 200n;
export const CLAIM_AMOUNT = CLAIM_DISPUTE + CLAIM_VOTE;

/** The mint policy for `cap` tokens, made once by spending `seed`. */
export function courtTokenScript(seed: OutRef, cap: bigint): Script {
  const code = applyParamsToScript(findValidator(requireBlueprint(), "court_token.mint"), [
    outRefData(seed),
    cap,
  ]);
  return { code, version: "V3", hash: resolveScriptHash(code, "V3") };
}

/** The script that has no spending path: what is sent to its address can never be spent. */
export function lockedForeverScript(): Script {
  // applied with no parameters so the code is encoded as the ledger hashes it
  const code = applyParamsToScript(findValidator(requireBlueprint(), "locked_forever.locked_forever.spend"), []);
  return { code, version: "V3", hash: resolveScriptHash(code, "V3") };
}

/** The policy id and name of the court token a seed and cap make. */
export function courtTokenOf(seed: OutRef, cap: bigint) {
  return { policyId: courtTokenScript(seed, cap).hash, name: COURT_TOKEN_NAME };
}

/**
 * Mint the whole supply, once, to the payer: the claim pool. The seed must be
 * an output of the payer. Fails on chain if the seed is already spent or the
 * amount is not the cap.
 */
export async function mintCourtToken(
  builder: TxBuilder,
  payer: Payer,
  seed: OutRef,
  cap: bigint,
): Promise<BuiltTx> {
  const snapshot = await builder.readPayer(payer);
  const seedUtxo = snapshot.utxos.find((u) => u.txHash === seed.txHash && u.outputIndex === seed.outputIndex);
  if (seedUtxo === undefined) throw new Error(`the payer does not hold the seed ${seed.txHash}#${seed.outputIndex}`);
  return builder.build(
    [
      spend.pubKey({ utxo: seedUtxo }),
      mint.plutus({
        script: courtTokenScript(seed, cap),
        redeemer: { data: mConStr0([]) },
        assets: { [COURT_TOKEN_NAME]: cap },
      }),
    ],
    { payer, canSelect: (u) => u.txHash !== seed.txHash || u.outputIndex !== seed.outputIndex },
  );
}

/**
 * Send `recipient` its claim from the pool, once: a wallet that already holds
 * any court token is refused. This limit is kept by whoever runs the pool.
 */
export async function claimCourtStake(
  builder: TxBuilder,
  fetcher: IFetcher,
  pool: Payer,
  recipient: string,
  token: { policyId: string; name: string },
  amount: bigint = CLAIM_AMOUNT,
): Promise<BuiltTx> {
  if (amount <= 0n || amount > CLAIM_AMOUNT) {
    throw new Error(`a claim is at most ${CLAIM_AMOUNT} of the court token, not ${amount}`);
  }
  const unit = token.policyId + token.name;
  const held = (await fetcher.fetchAddressUTxOs(recipient, unit)).length;
  if (held > 0) throw new Error(`${recipient} has already claimed court tokens`);
  return builder.build([output({ address: recipient, value: { [unit]: amount } })], { payer: pool });
}
