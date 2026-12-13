// Put each juror's court stake into one position, so that all of it votes in
// every court. A position votes once per poll whatever else it is locked for,
// so one position of 9,000 weighs 9,000 in each court, where three of 3,000
// weighed 3,000. A position can only be closed when no vote holds it, so this
// waits for every court the jurors voted in to end its voting first. Each step
// is recorded in deployments/preprod-court-juror.json as it lands, and a run
// that stopped part way picks up where it stopped.
//
//   WALLETS_FILE=<json with juror-1, juror-2, juror-3> npx tsx scripts/merge-jurors.ts

import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { chainNow, protocolContext, PUBLIC_TIMING } from "../../off-chain/src/context.ts";
import { closeStakePosition, createStakePosition, findPositions } from "../../off-chain/src/dao.ts";
import { createProvider, openWallet, TxBuilder, waitForTx, type BuiltTx, type MeshWallet } from "../../off-chain/src/node.ts";
import { decodeRecord } from "../../off-chain/src/record.ts";
import { deriveScripts } from "../../off-chain/src/scripts.ts";

const root = resolve(import.meta.dirname, "../..");
const file = resolve(root, "deployments/preprod-court-juror.json");
const provider = createProvider({ kind: "koios", network: "preprod" });
const builder = new TxBuilder({ network: "preprod", provider });
const record = decodeRecord(readFileSync(resolve(root, "deployments/preprod.json"), "utf8"));
const ctx = protocolContext({ timing: PUBLIC_TIMING, builder, fetcher: provider, networkId: 0, params: record.params, scripts: deriveScripts(record.params), refs: record.refs });
const phrases = JSON.parse(readFileSync(process.env.WALLETS_FILE ?? "", "utf8")) as Record<string, { mnemonic: string }>;
const open = (name: string) => openWallet(provider, 0, phrases[name]!.mnemonic.trim().split(/\s+/));

type Juror = { name: string; keyHash: string; address: string; reads: string; price: string; positions: string[]; stake?: string };
type Saved = { jurors: Juror[]; steps: Record<string, string>; [k: string]: unknown };
const saved = JSON.parse(readFileSync(file, "utf8")) as Saved;
const save = () => writeFileSync(file, `${JSON.stringify(saved, null, 2)}\n`);
const say = (line: string) => console.log(`${new Date().toISOString().slice(11, 19)} ${line}`);
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function again<T>(job: () => Promise<T>): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await job();
    } catch (error) {
      if (i >= 6) throw error;
      say(`trying again: ${String((error as Error)?.message ?? error).slice(0, 160)}`);
      await pause(5_000 * i);
    }
  }
}

async function step(name: string, wallet: MeshWallet, build: () => Promise<BuiltTx>): Promise<string> {
  if (saved.steps[name] !== undefined) return saved.steps[name]!;
  let built = await again(build);
  // the wallet's view can lag the chain: a build from it can repeat the last transaction, so wait and build again
  while (Object.values(saved.steps).includes(built.txHash)) {
    await pause(10_000);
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

await Promise.all(
  saved.jurors.map(async (j) => {
    if (saved.steps[`${j.name}-merged`] !== undefined) return;
    const wallet = await open(j.name);
    let positions = await findPositions(ctx, j.keyHash);
    const total = positions.reduce((n, p) => n + p.stake, 0n);
    if (positions.length <= 1) return say(`${j.name}: already one position`);
    // a position held by a running vote can not close: wait for those votes to end
    for (;;) {
      const now = await chainNow(provider);
      const until = Math.max(0, ...positions.flatMap((p) => p.datum.locks.map((l) => l.unlockTime)));
      if (until <= now) break;
      say(`${j.name}: a vote holds a position until ${new Date(until).toISOString()}; waiting`);
      await pause(Math.min(60_000, until - now + 5_000));
      positions = await findPositions(ctx, j.keyHash);
    }
    for (const [i, p] of positions.entries()) {
      await step(`${j.name}-close-${i + 1}`, wallet, async () => closeStakePosition(ctx, wallet, p, await chainNow(provider)));
    }
    const merged = await step(`${j.name}-merged`, wallet, async () => (await createStakePosition(ctx, wallet, total)).built);
    j.positions = [merged];
    j.stake = total.toString();
    save();
  }),
);
say("done");
