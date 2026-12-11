// A scripted run of the whole flow on a live network: a question is asked,
// a bet is offered and taken, the question is answered and finalised with no
// challenge, and the bet is settled. Every transaction hash is saved to
// deployments/<network>-smoke.json (or the file named by SMOKE_FILE).
//
//   WALLETS_FILE=<json with {asker, answerer, keeper} mnemonics> npm run smoke
//
// The deployment record deployments/<network>.json must exist. The wallets
// file is read here and never copied anywhere.

import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { type BuiltTx, MeshWallet, TxBuilder } from "@meshsdk/core";

import { betMarket, findBets, offer, settle, take, type BetUtxo } from "../src/bet.js";
import { chainNow, protocolContext, PUBLIC_TIMING, slotStart } from "../src/context.js";
import { deriveScripts } from "../src/scripts.js";
import { createProvider, loadEnv, resolveNetwork, waitForTx } from "../src/node.js";
import { answer, ask, finaliseUnchallenged, payerAddress, requireQuestion } from "../src/questions.js";
import { decodeRecord } from "../src/record.js";

const loaded = loadEnv();
if (!loaded.ok) {
  console.error(`missing configuration: ${loaded.missing.join(", ")}`);
  process.exit(1);
}
const env = loaded.env;
const provider = createProvider(env.provider);
const builder = new TxBuilder({ network: await resolveNetwork(env, provider), provider });

const record = decodeRecord(readFileSync(resolve(import.meta.dirname, "../../deployments", `${env.network}.json`), "utf8"));
const ctx = protocolContext({
  timing: PUBLIC_TIMING,
  builder,
  fetcher: provider,
  networkId: env.networkId,
  params: record.params,
  scripts: deriveScripts(record.params),
  refs: record.refs,
});

const phrases = JSON.parse(readFileSync(process.env.WALLETS_FILE ?? "", "utf8")) as Record<string, { mnemonic: string }>;
const wallet = async (name: string) => {
  const w = new MeshWallet({
    networkId: env.networkId,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words: phrases[name]!.mnemonic.trim().split(/\s+/) },
  });
  await w.init();
  return w;
};
const asker = await wallet(process.env.ASKER ?? "keeper");
const answerer = await wallet(process.env.ANSWERER ?? "demo-answerer");
const keeper = await wallet(process.env.KEEPER ?? "keeper");

const file = resolve(import.meta.dirname, "../../deployments", process.env.SMOKE_FILE ?? `${env.network}-smoke.json`);
const hashes: Record<string, string> = {};
const send = async (step: string, built: BuiltTx, who: MeshWallet) => {
  await built.sign();
  await built.submit();
  await waitForTx(provider, built.txHash, await who.getChangeAddress());
  hashes[step] = built.txHash;
  writeFileSync(file, JSON.stringify({ network: env.network, steps: hashes }, null, 2) + "\n");
  console.log(`${step}: ${built.txHash}`);
};
const until = async (time: number, why: string) => {
  console.log(`waiting for ${why}`);
  while ((await chainNow(provider)) < time) await new Promise((r) => setTimeout(r, 5_000));
};

const now = await chainNow(provider);
// QUESTION_ID carries on with a question a previous run asked
let id = process.env.QUESTION_ID ?? "";
if (id === "") {
  const asked = await ask(ctx, asker, {
    text: "Is this smoke run still on the preprod network?",
    source: "this run's own log",
    eventTime: slotStart(builder, now + 300_000),
    cancelBy: slotStart(builder, now + 150_000),
    voidRule: "void if the log is missing",
    requester: await payerAddress(ctx, asker),
    reward: 100_000_000n,
    answerBy: slotStart(builder, now + 3_600_000),
  });
  await send("ask", asked.built, asker);
  id = asked.id;
}
console.log(`question ${id}`);
const { cancelBy, eventTime } = (await requireQuestion(ctx, id)).datum.question;

if (record.bet === undefined) throw new Error("the deployment record names no bet fee");
const market = betMarket(ctx, record.bet);
const made = await offer(ctx, market, asker, { questionId: id, side: "yes", stake: 2_500_000n, takerBy: eventTime });
await send("bet-offer", made, asker);
const created = async (txHash: string): Promise<BetUtxo> => {
  for (let i = 0; i < 24; i++) {
    const found = (await findBets(ctx, market)).find((b) => b.utxo.input.txHash === txHash);
    if (found) return found;
    await new Promise((r) => setTimeout(r, 5_000));
  }
  throw new Error(`no bet appeared from ${txHash}`);
};
const listed = await created(made.txHash);

await until(cancelBy + 20_000, "the question to stop being cancellable");
const taken = await take(ctx, market, answerer, listed);
await send("bet-take", taken.built, answerer);
const matched = await created(taken.built.txHash);

await until(eventTime + 20_000, "the event time");
const answered = await answer(ctx, answerer, id, { answer: "yes", evidenceUrl: "https://example.org/smoke" });
await send("answer", answered.built, answerer);

const window = (await requireQuestion(ctx, id)).datum.terms.answerWindow;
await until(answered.at + window + 20_000, "the challenge window to close");
await send("finalise-unchallenged", await finaliseUnchallenged(ctx, keeper, id), keeper);

const settled = await settle(ctx, market, keeper, matched);
await send("bet-settle", settled.built, keeper);
console.log(`bet settled as ${settled.verdict}`);
