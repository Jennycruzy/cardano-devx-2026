// Spread the operator's court stake over three juror keys, so that no one key
// holds most of the staked voting weight. The keeper's own positions are
// closed, the court token goes to three juror wallets that stake it in their
// own positions, and most of the deployer's spare court token goes to the
// address with no spending path, so neither key could stake its way past half
// later. Each step is recorded in deployments/preprod-court-juror.json as it
// lands, and a run that stopped part way picks up where it stopped.
//
//   WALLETS_FILE=<json with keeper, deployer, juror-1, juror-2, juror-3> npx tsx scripts/split-jurors.ts

import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { chainNow, protocolContext, PUBLIC_TIMING } from "../../off-chain/src/context.ts";
import { closeStakePosition, courtTokenUnit, createStakePosition, findPositions } from "../../off-chain/src/dao.ts";
import { createProvider, openWallet, output, TxBuilder, waitForTx, type BuiltTx, type MeshWallet } from "../../off-chain/src/node.ts";
import { keyHashOf } from "../../off-chain/src/questions.ts";
import { decodeRecord } from "../../off-chain/src/record.ts";
import { deriveScripts } from "../../off-chain/src/scripts.ts";

const root = resolve(import.meta.dirname, "../..");
const file = resolve(root, "deployments/preprod-court-juror.json");
const provider = createProvider({ kind: "koios", network: "preprod" });
const builder = new TxBuilder({ network: "preprod", provider });
const record = decodeRecord(readFileSync(resolve(root, "deployments/preprod.json"), "utf8"));
const ctx = protocolContext({ timing: PUBLIC_TIMING, builder, fetcher: provider, networkId: 0, params: record.params, scripts: deriveScripts(record.params), refs: record.refs });
const lockedForever = JSON.parse(readFileSync(resolve(root, "deployments/preprod-court-lock.json"), "utf8")).lockedForever.address as string;
const phrases = JSON.parse(readFileSync(process.env.WALLETS_FILE ?? "", "utf8")) as Record<string, { mnemonic: string }>;
const open = (name: string) => openWallet(provider, 0, phrases[name]!.mnemonic.trim().split(/\s+/));
const unit = courtTokenUnit(ctx);

/** Each juror's stake, in positions of this size (one position votes in one court at a time). */
const PER_JUROR = [3_000n, 3_000n, 3_000n];
/** What the deployer keeps of its spare court token; the rest is locked for good. */
const DEPLOYER_KEEPS = 8_800n;
const JURORS = [
  { name: "juror-1", reads: "CoinGecko (prices) and Koios (blocks)", price: "coingecko" },
  { name: "juror-2", reads: "Kraken (prices) and Koios (blocks)", price: "kraken" },
  { name: "juror-3", reads: "CoinGecko and Kraken, void when they disagree (prices), and Koios (blocks)", price: "both" },
] as const;

type Saved = {
  network: string;
  faucetCourtPerDay: number;
  keeperAddress: string;
  jurors?: { name: string; keyHash: string; address: string; reads: string; price: string; positions: string[] }[];
  steps: Record<string, string>;
  [k: string]: unknown;
};
const saved = JSON.parse(readFileSync(file, "utf8")) as Saved;
const save = () => writeFileSync(file, `${JSON.stringify(saved, null, 2)}\n`);
const say = (line: string) => console.log(`${new Date().toISOString().slice(11, 19)} ${line}`);

async function again<T>(job: () => Promise<T>): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await job();
    } catch (error) {
      if (i >= 6) throw error;
      say(`trying again: ${String((error as Error)?.message ?? error).slice(0, 160)}`);
      await new Promise((r) => setTimeout(r, 5_000 * i));
    }
  }
}

async function step(name: string, wallet: MeshWallet, build: () => Promise<BuiltTx>): Promise<string> {
  if (saved.steps[name] !== undefined) return saved.steps[name]!;
  // the wallet's view can lag the chain: a build from it can repeat the last transaction, so wait and build again
  let built = await again(build);
  while (Object.values(saved.steps).includes(built.txHash)) {
    await new Promise((r) => setTimeout(r, 10_000));
    built = await again(build);
  }
  await built.sign();
  await built.submit();
  await waitForTx(provider, built.txHash, await wallet.getChangeAddress());
  saved.steps[name] = built.txHash;
  save();
  say(`${name} ${built.txHash}`);
  return built.txHash;
}

const keeper = await open("keeper");
const deployer = await open("deployer");
const keeperHash = keyHashOf(await keeper.getChangeAddress());

// 1. the keeper's own positions close, and their court token comes back to its wallet
const now = await chainNow(provider);
const mine = await findPositions(ctx, keeperHash);
for (const [i, p] of mine.entries()) {
  if (p.datum.locks.some((l) => l.unlockTime > now)) throw new Error(`a keeper position is still locked by a vote until ${new Date(Math.max(...p.datum.locks.map((l) => l.unlockTime))).toISOString()}`);
  await step(`close-keeper-position-${i + 1}`, keeper, async () => closeStakePosition(ctx, keeper, p, await chainNow(provider)));
}

// 2. each juror gets its court token and some ADA for fees
const jurors = await Promise.all(JURORS.map(async (j) => ({ ...j, wallet: await open(j.name) })));
const total = PER_JUROR.reduce((a, b) => a + b, 0n);
// one plain-ADA output per position to seed it (the stake policy mints one position from one such output), and one with the token
const outs = (
  await Promise.all(
    jurors.map(async (j) => {
      const address = await j.wallet.getChangeAddress();
      return [...PER_JUROR.map(() => output({ address, value: { lovelace: 15_000_000n } })), output({ address, value: { lovelace: 10_000_000n, [unit]: total } })];
    }),
  )
).flat();
await step("fund-jurors", keeper, () => ctx.builder.build(outs, { payer: keeper }));

// 3. each juror stakes in its own positions, side by side
saved.jurors = await Promise.all(
  jurors.map(async (j) => {
    const positions: string[] = [];
    for (const [i, amount] of PER_JUROR.entries()) {
      positions.push(await step(`${j.name}-stake-${i + 1}`, j.wallet, async () => (await createStakePosition(ctx, j.wallet, amount)).built));
    }
    const address = await j.wallet.getChangeAddress();
    delete saved.ownerKeyHash;
    delete saved.positionAmount;
    return { name: j.name, keyHash: keyHashOf(address), address, reads: j.reads, price: j.price, positions };
  }),
);
save();

// 4. the deployer's spare court token, all but a little, goes where nobody can spend it
const deployerHeld = (await provider.fetchAddressUTxOs(await deployer.getChangeAddress())).reduce((n, u) => n + BigInt(u.output.amount.find((a) => a.unit === unit)?.quantity ?? "0"), 0n);
if (saved.steps["lock-deployer-spare"] === undefined && deployerHeld > DEPLOYER_KEEPS) {
  const amount = deployerHeld - DEPLOYER_KEEPS;
  await step("lock-deployer-spare", deployer, () => ctx.builder.build([output({ address: lockedForever, value: { lovelace: 2_000_000n, [unit]: amount } })], { payer: deployer }));
  saved.deployerLocked = amount.toString();
  saved.deployerKeeps = DEPLOYER_KEEPS.toString();
  save();
}
say("done");
