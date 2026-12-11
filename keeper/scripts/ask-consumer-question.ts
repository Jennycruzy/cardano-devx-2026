// Ask the one real question the consumer contracts are run against:
// an ADA/USD price question in the keeper's own wording, so the answer bot
// answers it from CoinGecko and Kraken and the keeper settles it.
//
//   WALLETS_FILE=<json with {runA: {mnemonic}}> THRESHOLD=0.1200 npx tsx scripts/ask-consumer-question.ts

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { MeshWallet, TxBuilder } from "@meshsdk/core";

import { chainNow, protocolContext, PUBLIC_TIMING, slotStart } from "../../off-chain/src/context.js";
import { deriveScripts } from "../../off-chain/src/scripts.js";
import { createProvider, loadEnv, resolveNetwork, waitForTx } from "../../off-chain/src/node.js";
import { ask, payerAddress } from "../../off-chain/src/questions.js";
import { decodeRecord } from "../../off-chain/src/record.js";
import { formFor, minuteAfter } from "../src/questions.ts";

const loaded = loadEnv();
if (!loaded.ok) throw new Error(`missing configuration: ${loaded.missing.join(", ")}`);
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
const wallet = new MeshWallet({
  networkId: env.networkId,
  fetcher: provider,
  submitter: provider,
  key: { type: "mnemonic", words: phrases[process.env.ASKER ?? "runA"]!.mnemonic.trim().split(/\s+/) },
});
await wallet.init();

const now = await chainNow(provider);
const threshold = Number(process.env.THRESHOLD ?? "0.12");
const form = formFor({ kind: "price", threshold, eventTime: minuteAfter(Math.max(now, Date.now()) + 11 * 60_000) }, now);
const asked = await ask(ctx, wallet, {
  text: form.text,
  source: form.source,
  voidRule: form.voidRule,
  eventTime: form.eventTime,
  answerBy: form.eventTime + 20 * 60_000,
  cancelBy: slotStart(builder, now + 5 * 60_000),
  requester: await payerAddress(ctx, wallet),
  reward: 0n,
});
await asked.built.sign();
await asked.built.submit();
await waitForTx(provider, asked.built.txHash, await wallet.getChangeAddress());
console.log(JSON.stringify({ id: asked.id, tx: asked.built.txHash, text: form.text, eventTime: form.eventTime }));
