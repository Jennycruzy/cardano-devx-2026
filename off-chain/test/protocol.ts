import { type BuiltTx, type MeshWallet, output } from "@meshsdk/core";

import { LOCAL_TIMING } from "../src/context.js";
import { courtTokenOf, mintCourtToken } from "../src/court-token.js";
import { deploy, type Deployment } from "../src/deploy.js";
import type { Terms } from "../src/data.js";
import type { ProtocolParams, ProtocolScripts } from "../src/scripts.js";
import { keyHashOf } from "../src/questions.js";
import type { Env } from "./env.js";

/** The whole supply of the test court token. */
export const COURT_TOKEN_CAP = 1_000_000n;

/** The court's thresholds and phase lengths on a devnet: ten-odd second phases. */
export const COURT = {
  thresholds: { create: 100n, cosign: 50n, accept: 100n, vote: 50n, execute: 150n },
  timings: { draftLength: 25_000, votingLength: 12_000, tallyLength: 12_000 },
};

export const BOND = 5_000_000n;
export const REWARD = 100_000_000n;
export const FEE_BPS = 200;
export const ANSWER_WINDOW = 30_000;

let poolTail: Promise<unknown> = Promise.resolve();
/** Run pool spends one after another: scenarios run side by side, and the pool's outputs can be spent once. */
export function poolLine<T>(job: () => Promise<T>): Promise<T> {
  const run = poolTail.then(job, job);
  poolTail = run.catch(() => undefined);
  return run;
}

/**
 * Send `wallet` `quantity` of the court token from the pool. Test wallets
 * need more than a real claim gives; the claim itself is tested on its own.
 */
export async function giveCourtTokens(env: Env, protocol: Protocol, wallet: MeshWallet, quantity: bigint): Promise<void> {
  const token = protocol.deployment.ctx.params.courtToken;
  const address = await wallet.getChangeAddress();
  await poolLine(async () => {
    const built: BuiltTx = await env.builder.build(
      [output({ address, value: { [token.policyId + token.name]: quantity } })],
      { payer: protocol.deployer },
    );
    await env.send(built, "give-court-tokens");
  });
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
export async function newActors(env: Env, protocol: Protocol): Promise<Actors> {
  const [requester, answerer, judge, keeper] = [
    await env.newWallet(ada(300), ada(200)),
    await env.newWallet(ada(200), ada(100)),
    await env.newWallet(...Array.from({ length: 6 }, () => ada(60))),
    await env.newWallet(ada(200), ada(100)),
  ];
  await giveCourtTokens(env, protocol, judge!, 1_000n);
  return { requester: requester!, answerer: answerer!, judge: judge!, keeper: keeper! };
}

/** The protocol, deployed. */
export type Protocol = {
  /** Run the deployment again, as after an interruption: `sent` lists the steps it had to do. */
  deployAgain(previous?: Deployment): Promise<{ deployment: Deployment; sent: string[] }>;
  /** The output whose spending made the court token. */
  courtTokenSeed: { txHash: string; outputIndex: number };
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
  const seeds = utxos.filter((u) => u.output.amount.length === 1).slice(0, 3);

  // the court token: its whole supply, made once, held by the deployer as the claim pool
  const tokenSeed = seeds[2]!.input;
  const courtToken = courtTokenOf(tokenSeed, COURT_TOKEN_CAP);
  await env.send(await mintCourtToken(env.builder, deployer, tokenSeed, COURT_TOKEN_CAP), "mint-court-token");

  const params: ProtocolParams = {
    settingsSeed: seeds[0]!.input,
    settingsAuthKeyHash: keyHashOf(await deployer.getChangeAddress()),
    settingsApplyDelay: 4_000,
    courtSeed: seeds[1]!.input,
    courtToken,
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
  const run = async (previous?: Deployment) => {
    const sent: string[] = [];
    const deployment = await deploy({
      builder: env.builder,
      fetcher: env.fetcher,
      networkId: env.networkId,
      timing: LOCAL_TIMING,
      params,
      terms,
      payer: deployer,
      previous,
      send: async (built, step) => {
        sent.push(step);
        await env.send(built, step);
      },
    });
    return { deployment, sent };
  };
  const { deployment } = await run();
  return {
    courtTokenSeed: tokenSeed,
    deployment,
    deployer,
    feeAddress,
    sinkAddress,
    deployAgain: async (previous) => run(previous),
  };
}
