// Moves court stake from the deployer to the keeper wallet and stakes it in
// several positions, so the keeper's juror can vote in more than one court and
// the faucet can not hand out enough in a day to outvote it. The record goes
// to deployments/<network>-court-juror.json.
//
//   WALLETS_FILE=<json with {deployer, keeper}> POSITIONS=4 EACH=5000 npx tsx scripts/stake-juror.ts
//
// The wallets file is read here and never copied anywhere.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { type BuiltTx, MeshWallet, TxBuilder } from "@meshsdk/core";

import { courtTokenUnit, createStakePosition, findPositions } from "../src/dao.js";
import { build, protocolContext, PUBLIC_TIMING } from "../src/context.js";
import { createProvider, loadEnv, resolveNetwork, waitForTx } from "../src/node.js";
import { keyHashOf, payerAddress } from "../src/questions.js";
import { decodeRecord } from "../src/record.js";
import { deriveScripts } from "../src/scripts.js";
import { output } from "../src/node.js";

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
  const w = new MeshWallet({ networkId: env.networkId, fetcher: provider, submitter: provider, key: { type: "mnemonic", words: phrases[name]!.mnemonic.trim().split(/\s+/) } });
  await w.init();
  return w;
};
const deployer = await open("deployer");
const keeper = await open("keeper");
const keeperAddress = await payerAddress(ctx, keeper);
const positionsWanted = Number(process.env.POSITIONS ?? "4");
const each = BigInt(process.env.EACH ?? "5000");

const file = resolve(deployments, `${env.network}-court-juror.json`);
const saved: { network: string; ownerKeyHash: string; keeperAddress: string; faucetCourtPerDay: number; positionAmount: string; steps: Record<string, string> } = existsSync(file)
  ? JSON.parse(readFileSync(file, "utf8"))
  : { network: env.network, ownerKeyHash: keyHashOf(keeperAddress), keeperAddress, faucetCourtPerDay: Number(process.env.FAUCET_COURT_PER_DAY ?? "1500"), positionAmount: each.toString(), steps: {} };
const save = () => writeFileSync(file, JSON.stringify(saved, null, 2) + "\n");
const send = async (step: string, built: BuiltTx, who: MeshWallet) => {
  await built.sign();
  await built.submit();
  await waitForTx(provider, built.txHash, await who.getChangeAddress());
  saved.steps[step] = built.txHash;
  save();
  console.log(`${step}: ${built.txHash}`);
};

const unit = courtTokenUnit(ctx);
const held = async () => {
  const snap = await ctx.builder.readPayer(keeper);
  return snap.utxos.reduce((n, u) => n + BigInt(u.value[unit] ?? 0), 0n);
};
const have = (await findPositions(ctx, keyHashOf(keeperAddress))).filter((p) => p.stake === each).length;
const need = BigInt(positionsWanted - have);
if (need > 0n) {
  const missing = need * each - (await held());
  if (missing > 0n && saved.steps["send-stake"] === undefined) {
    await send("send-stake", await build(ctx, [output({ address: keeperAddress, value: { lovelace: 20_000_000n, [unit]: missing } })], deployer), deployer);
  }
}
for (let i = have; i < positionsWanted; i++) {
  if (saved.steps[`stake-${i + 1}`] !== undefined) continue;
  const snap = await ctx.builder.readPayer(keeper);
  if (!snap.utxos.some((u) => Object.keys(u.value).length === 1 && BigInt(u.value.lovelace ?? 0) >= 5_000_000n)) {
    await send(`prepare-${i + 1}`, await build(ctx, [output({ address: keeperAddress, value: { lovelace: 10_000_000n } })], keeper), keeper);
  }
  await send(`stake-${i + 1}`, (await createStakePosition(ctx, keeper, each)).built, keeper);
}
const final = await findPositions(ctx, keyHashOf(keeperAddress));
console.log(`keeper positions: ${final.map((p) => p.stake).join(", ")}`);
