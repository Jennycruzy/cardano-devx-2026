// Runs the price-protection script on a live network from start to end: a
// question is asked, two vaults are locked against it, the question is
// answered and finalised, both vaults are settled, and an early refund is
// refused. State is kept in deployments/<network>-consumers.json (the
// "protection" section and the protection steps), so the run can be resumed.
//
//   FUNDER=deployer CLAIMER=keeper ASKER=asker ANSWERER=demo-answerer \
//     WALLETS_FILE=<json> npx tsx scripts/protection-run.ts
//
// The wallets file holds mnemonics by name and is read here and never copied
// anywhere.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { type BuiltTx, MeshWallet, TxBuilder } from "@meshsdk/core";

import {
  expireProtection,
  findProtections,
  lockProtection,
  protectionMarket,
  settleProtection,
} from "../src/consumers.js";
import { chainNow, protocolContext, PUBLIC_TIMING, slotStart } from "../src/context.js";
import { createProvider, loadEnv, resolveNetwork, waitForTx } from "../src/node.js";
import { answer, ask, finaliseUnchallenged, payerAddress, requireQuestion } from "../src/questions.js";
import { decodeRecord } from "../src/record.js";
import { deriveScripts } from "../src/scripts.js";

const loaded = loadEnv();
if (!loaded.ok) throw new Error(`missing configuration: ${loaded.missing.join(", ")}`);
const env = loaded.env;
const provider = createProvider(env.provider);
const builder = new TxBuilder({ network: await resolveNetwork(env, provider), provider });
const deployments = resolve(import.meta.dirname, "../../deployments");
const record = decodeRecord(readFileSync(resolve(deployments, `${env.network}.json`), "utf8"));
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
const open = async (name: string) => {
  const w = new MeshWallet({
    networkId: env.networkId,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words: phrases[name]!.mnemonic.trim().split(/\s+/) },
  });
  await w.init();
  return w;
};
const funder = await open(process.env.FUNDER ?? "deployer");
const claimer = await open(process.env.CLAIMER ?? "keeper");
const asker = await open(process.env.ASKER ?? "asker");
const answerer = await open(process.env.ANSWERER ?? "demo-answerer");
const claimerAddress = await payerAddress(ctx, claimer);

type Saved = {
  network: string;
  questions?: { vesting?: { id: string; text: string; askTx: string }; protection?: { id: string; text: string; askTx: string } };
  authority?: { yes: string; no: string; void: string };
  vestingAddress?: string;
  protection?: { hash: string; address: string };
  steps: Record<string, string>;
  rejected: { what: string; reason: string }[];
};
const file = resolve(deployments, `${env.network}-consumers.json`);
const saved: Saved = existsSync(file)
  ? (JSON.parse(readFileSync(file, "utf8")) as Saved)
  : { network: env.network, steps: {}, rejected: [] };
const save = () => writeFileSync(file, JSON.stringify(saved, null, 2) + "\n");

const send = async (step: string, built: BuiltTx, who: MeshWallet) => {
  await built.sign();
  await built.submit();
  await waitForTx(provider, built.txHash, await who.getChangeAddress());
  saved.steps[step] = built.txHash;
  save();
  console.log(`${step}: ${built.txHash}`);
};
const rejects = async (what: string, attempt: () => Promise<BuiltTx>) => {
  try {
    await attempt();
  } catch (error) {
    const reason = String((error as { message?: unknown })?.message ?? error).replace(/\s+/g, " ").slice(0, 600);
    saved.rejected.push({ what, reason });
    save();
    console.log(`refused as it should be: ${what}`);
    return;
  }
  throw new Error(`expected the chain rules to refuse: ${what}`);
};

const market = protectionMarket(ctx);
const until = async (time: number, why: string) => {
  console.log(`waiting for ${why}`);
  while ((await chainNow(provider)) < time) await new Promise((r) => setTimeout(r, 5_000));
};

// a different script hash means the earlier protection steps belong to another script
if (saved.protection !== undefined && saved.protection.hash !== market.script.hash) {
  for (const step of ["lock-protection-yes", "lock-protection-no", "settle-protection-yes", "settle-protection-no"]) delete saved.steps[step];
  delete saved.steps["protection-ask"];
}
const now = await chainNow(provider);
let id = saved.steps["protection-ask"] === undefined ? "" : saved.questions?.protection?.id ?? "";
if (id === "") {
  const asked = await ask(ctx, asker, {
    text: "Is this protection run still on the preprod network?",
    source: "this run's own log",
    eventTime: slotStart(builder, now + 300_000),
    cancelBy: slotStart(builder, now + 150_000),
    voidRule: "void if the log is missing",
    requester: await payerAddress(ctx, asker),
    reward: 100_000_000n,
    answerBy: slotStart(builder, now + 3_600_000),
  });
  await send("protection-ask", asked.built, asker);
  id = asked.id;
  saved.questions = { ...saved.questions, protection: { id, text: "Is this protection run still on the preprod network?", askTx: asked.built.txHash } };
}
saved.protection = { hash: market.script.hash, address: market.address };
save();
console.log(`question ${id}, protection script ${market.script.hash}`);

for (const paysOn of ["yes", "no"] as const) {
  if (saved.steps[`lock-protection-${paysOn}`] === undefined) {
    const { built, datum } = await lockProtection(ctx, market, funder, { questionId: id, beneficiary: claimerAddress, paysOn, lovelace: 5_000_000n });
    console.log(`vault deadline ${datum.deadline}`);
    await send(`lock-protection-${paysOn}`, built, funder);
  }
}

const { eventTime } = (await requireQuestion(ctx, id)).datum.question;
const vaultFor = async (paysOn: "yes" | "no") => {
  for (let i = 0; i < 24; i++) {
    const found = (await findProtections(ctx, market)).find((v) => v.utxo.input.txHash === saved.steps[`lock-protection-${paysOn}`]);
    if (found !== undefined) return found;
    await new Promise((r) => setTimeout(r, 5_000));
  }
  throw new Error(`the ${paysOn} vault did not appear`);
};
const vaults = async () => {
  for (let i = 0; i < 24; i++) {
    const found = await findProtections(ctx, market);
    const yes = found.find((v) => v.utxo.input.txHash === saved.steps["lock-protection-yes"]);
    const no = found.find((v) => v.utxo.input.txHash === saved.steps["lock-protection-no"]);
    if (yes !== undefined && no !== undefined) return { yes, no };
    await new Promise((r) => setTimeout(r, 5_000));
  }
  throw new Error("the vaults did not appear");
};
if (saved.steps["settle-protection-yes"] === undefined) {
  const locked = await vaults();
  await rejects("refund a vault before its deadline", () => expireProtection(ctx, market, funder, locked.yes));
}

if ((await requireQuestion(ctx, id)).datum.state.kind === "open") {
  await until(eventTime + 20_000, "the event time");
  const answered = await answer(ctx, answerer, id, { answer: "yes", evidenceUrl: "https://example.org/protection-run" });
  await send("protection-answer", answered.built, answerer);
}
const q = await requireQuestion(ctx, id);
if (q.datum.state.kind === "answered") {
  await until(q.datum.state.at + q.datum.terms.answerWindow + 20_000, "the challenge window to close");
  // the keeper may finalise it first; then there is nothing to send
  try {
    await send("protection-finalise", await finaliseUnchallenged(ctx, claimer, id), claimer);
  } catch (error) {
    if ((await requireQuestion(ctx, id)).datum.state.kind !== "final") throw error;
  }
}
for (let i = 0; i < 24 && (await requireQuestion(ctx, id)).datum.state.kind !== "final"; i++) await new Promise((r) => setTimeout(r, 5_000));
for (const paysOn of ["yes", "no"] as const) {
  if (saved.steps[`settle-protection-${paysOn}`] !== undefined) continue;
  const vault = await vaultFor(paysOn);
  const { built, paidTo, verdict } = await settleProtection(ctx, market, claimer, vault);
  await send(`settle-protection-${paysOn}`, built, claimer);
  console.log(`protection (pays on ${paysOn}) settled as ${verdict}, paid ${paidTo}`);
}
