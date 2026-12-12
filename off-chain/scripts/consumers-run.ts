// Runs the consumer contracts against one settled question on a live network.
// State is kept in deployments/<network>-consumers.json, so every stage can be
// re-run after an interruption.
//
//   STAGE=lock    QUESTION_ID=<id> WALLETS_FILE=<json> npx tsx scripts/consumers-run.ts
//   STAGE=unlock  WALLETS_FILE=<json> npx tsx scripts/consumers-run.ts
//
// The wallets file holds mnemonics ({funder, claimer} by name, see FUNDER and
// CLAIMER) and is read here and never copied anywhere.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { type BuiltTx, MeshWallet, TxBuilder } from "@meshsdk/core";

import { authorityScripts, registerAuthority } from "../src/bet.js";
import {
  claimGated,
  findGated,
  findProtections,
  lockGated,
  lockProtection,
  protectionMarket,
  settleProtection,
  vestingAddress,
} from "../src/consumers.js";
import { chainNow, protocolContext, PUBLIC_TIMING, slotStart } from "../src/context.js";
import { createProvider, loadEnv, resolveNetwork, waitForTx } from "../src/node.js";
import { payerAddress, requireQuestion } from "../src/questions.js";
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
const funder = await open(process.env.FUNDER ?? "runA");
const claimer = await open(process.env.CLAIMER ?? "runB");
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
const stage = process.env.STAGE ?? "lock";

if (stage === "lock") {
  const id = process.env.QUESTION_ID ?? saved.questions?.vesting?.id ?? "";
  if (id === "") throw new Error("QUESTION_ID is required");
  const q = await requireQuestion(ctx, id);
  saved.questions = { ...saved.questions, vesting: { id, text: q.datum.question.text, askTx: process.env.ASK_TX ?? saved.questions?.vesting?.askTx ?? "" } };
  const auth = authorityScripts(ctx, id);
  saved.authority = { yes: auth.yes.hash, no: auth.no.hash, void: auth.void.hash };
  saved.vestingAddress = vestingAddress(ctx);
  saved.protection = { hash: market.script.hash, address: market.address };
  save();

  if (saved.steps["register-authority"] === undefined) {
    await send("register-authority", await registerAuthority(ctx, funder, id, ["yes", "no"]), funder);
  }
  const now = await chainNow(provider);
  const start = slotStart(builder, now);
  const gated = (verdict: "yes" | "no") => ({
    questionId: id,
    verdict,
    locker: "",
    lovelace: 3_000_000n,
    startTime: start,
    endTime: start + 120_000,
    recoveryTime: start + 3 * 86_400_000,
  });
  const locker = await payerAddress(ctx, funder);
  for (const verdict of ["yes", "no"] as const) {
    if (saved.steps[`lock-vesting-${verdict}`] === undefined) {
      await send(`lock-vesting-${verdict}`, await lockGated(ctx, funder, { ...gated(verdict), locker }), funder);
    }
  }
  for (const paysOn of ["yes", "no"] as const) {
    if (saved.steps[`lock-protection-${paysOn}`] === undefined) {
      const { built } = await lockProtection(ctx, market, funder, { questionId: id, beneficiary: claimerAddress, paysOn, lovelace: 5_000_000n });
      await send(`lock-protection-${paysOn}`, built, funder);
    }
  }
  // before the question is settled the vault holds
  const vault = (await findGated(ctx, auth.yes.hash)).find((g) => g.utxo.input.txHash === saved.steps["lock-vesting-yes"]);
  if (vault !== undefined && saved.rejected.every((r) => r.what !== "claim before the question is settled")) {
    await rejects("claim before the question is settled", () =>
      claimGated(ctx, claimer, vault, id, "yes", slotStart(builder, now) + 120_000),
    );
  }
  const state = (await requireQuestion(ctx, id)).datum.state;
  console.log(`question is ${state.kind}`);
}

if (stage === "unlock") {
  const id = saved.questions?.vesting?.id ?? "";
  const q = await requireQuestion(ctx, id);
  if (q.datum.state.kind !== "final") throw new Error(`the question is ${q.datum.state.kind}, not settled yet`);
  const verdict = q.datum.state.answer;
  const other = verdict === "yes" ? "no" : "yes";
  console.log(`question settled as ${verdict}`);
  const auth = authorityScripts(ctx, id);
  const from = slotStart(builder, await chainNow(provider));

  const wrong = (await findGated(ctx, auth[other].hash)).find((g) => g.utxo.input.txHash === saved.steps[`lock-vesting-${other}`]);
  if (wrong !== undefined && saved.rejected.every((r) => r.what !== `claim the ${other} vault when the question settled ${verdict}`)) {
    await rejects(`claim the ${other} vault when the question settled ${verdict}`, () => claimGated(ctx, claimer, wrong, id, other, from));
  }
  const right = (await findGated(ctx, auth[verdict].hash)).find((g) => g.utxo.input.txHash === saved.steps[`lock-vesting-${verdict}`]);
  if (right !== undefined && saved.steps["claim-vesting"] === undefined) {
    await send("claim-vesting", await claimGated(ctx, claimer, right, id, verdict, from), claimer);
  }
  for (const paysOn of ["yes", "no"] as const) {
    const vault = (await findProtections(ctx, market)).find((v) => v.utxo.input.txHash === saved.steps[`lock-protection-${paysOn}`]);
    if (vault === undefined || saved.steps[`settle-protection-${paysOn}`] !== undefined) continue;
    const { built, paidTo } = await settleProtection(ctx, market, claimer, vault);
    await send(`settle-protection-${paysOn}`, built, claimer);
    console.log(`protection (pays on ${paysOn}) paid ${paidTo}`);
  }
}
