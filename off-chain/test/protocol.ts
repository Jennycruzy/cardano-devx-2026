import {
  applyCborEncoding,
  type BuiltTx,
  mConStr0,
  mint,
  type MeshWallet,
  resolveScriptHash,
} from "@meshsdk/core";

import { LOCAL_TIMING } from "../src/context.js";
import { deploy, type Deployment } from "../src/deploy.js";
import type { Terms } from "../src/data.js";
import type { ProtocolParams, ProtocolScripts } from "../src/scripts.js";
import { keyHashOf } from "../src/questions.js";
import type { Env } from "./env.js";

/** A minting script that approves everything: the court token on a devnet. */
const ALWAYS_TRUE = applyCborEncoding("5101010023259800a518a4d136564004ae69");
export const COURT_TOKEN = {
  policyId: resolveScriptHash(ALWAYS_TRUE, "V3"),
  name: "7374616e64696e67", // "standing"
};

/** The court's thresholds and phase lengths on a devnet: ten-odd second phases. */
export const COURT = {
  thresholds: { create: 100n, cosign: 50n, accept: 100n, vote: 50n, execute: 150n },
  timings: { draftLength: 25_000, votingLength: 12_000, tallyLength: 12_000 },
};

export const BOND = 5_000_000n;
export const REWARD = 100_000_000n;
export const FEE_BPS = 200;
export const ANSWER_WINDOW = 30_000;

/** Give `wallet` `quantity` of the court token. */
export async function giveCourtTokens(env: Env, wallet: MeshWallet, quantity: bigint): Promise<void> {
  const built: BuiltTx = await env.builder.build(
    mint.plutus({
      script: { code: ALWAYS_TRUE, version: "V3" },
      redeemer: { data: mConStr0([]) },
      assets: { [COURT_TOKEN.name]: quantity },
    }),
    { payer: wallet },
  );
  await env.send(built, "mint-court-token");
}

export type Actors = {
  requester: MeshWallet;
  answerer: MeshWallet;
  /** Disputes, and votes from a second position. */
  judge: MeshWallet;
  keeper: MeshWallet;
};

const ada = (n: number) => BigInt(n) * 1_000_000n;

/** A fresh set of people. Scenarios that run side by side must not share wallets. */
export async function newActors(env: Env): Promise<Actors> {
  const [requester, answerer, judge, keeper] = [
    await env.newWallet(ada(300), ada(200)),
    await env.newWallet(ada(200), ada(100)),
    await env.newWallet(...Array.from({ length: 6 }, () => ada(60))),
    await env.newWallet(ada(200), ada(100)),
  ];
  await giveCourtTokens(env, judge!, 1_000n);
  return { requester: requester!, answerer: answerer!, judge: judge!, keeper: keeper! };
}

/** The protocol, deployed. */
export type Protocol = {
  deployment: Deployment;
  deployer: MeshWallet;
  feeAddress: string;
  sinkAddress: string;
};

/** Deploy the protocol with its court and terms. */
export async function bringUp(env: Env): Promise<Protocol> {
  const deployer = await env.newWallet(ada(1_000), ada(1_000), ada(500), ada(500), ada(500));
  const fees = await env.newWallet(ada(10));
  const sink = await env.newWallet(ada(10));
  const feeAddress = await fees.getChangeAddress();
  const sinkAddress = await sink.getChangeAddress();

  const utxos = await deployer.getUtxos();
  const seeds = utxos.filter((u) => u.output.amount.length === 1).slice(0, 2);
  const params: ProtocolParams = {
    settingsSeed: seeds[0]!.input,
    settingsAuthKeyHash: keyHashOf(await deployer.getChangeAddress()),
    settingsApplyDelay: 4_000,
    courtSeed: seeds[1]!.input,
    courtToken: COURT_TOKEN,
    courtThresholds: COURT.thresholds,
    courtTimings: COURT.timings,
  };
  const terms = (scripts: ProtocolScripts): Terms => ({
    answerWindow: ANSWER_WINDOW,
    bond: BOND,
    feeBps: FEE_BPS,
    feeAddress,
    effectYes: scripts.effects.yes.hash,
    effectNo: scripts.effects.no.hash,
    effectVoid: scripts.effects.void.hash,
    maxCourt:
      COURT.timings.draftLength + COURT.timings.votingLength + COURT.timings.tallyLength + 4_000,
    sinkAddress,
    maxBetPerBondBps: 5_000,
    recordAda: 6_000_000n,
  });
  const deployment = await deploy({
    builder: env.builder,
    fetcher: env.fetcher,
    networkId: env.networkId,
    timing: LOCAL_TIMING,
    params,
    terms,
    payer: deployer,
    send: async (built, step) => {
      await env.send(built, step);
    },
  });
  return { deployment, deployer, feeAddress, sinkAddress };
}
