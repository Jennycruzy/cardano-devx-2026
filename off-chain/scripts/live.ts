// What the scripted runs on a live network share: the connection, the
// deployment record, the wallets (read from WALLETS_FILE, never copied
// anywhere) and a recorder that saves each transaction hash as it lands.

import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { type BuiltTx, MeshWallet, TxBuilder } from "@meshsdk/core";

import { chainNow, protocolContext, PUBLIC_TIMING } from "../src/context.js";
import { createProvider, loadEnv, resolveNetwork, waitForTx } from "../src/node.js";
import { decodeRecord } from "../src/record.js";
import { deriveScripts } from "../src/scripts.js";

const loaded = loadEnv();
if (!loaded.ok) {
  console.error(`missing configuration: ${loaded.missing.join(", ")}`);
  process.exit(1);
}
export const env = loaded.env;
export const provider = createProvider(env.provider);
export const builder = new TxBuilder({ network: await resolveNetwork(env, provider), provider });

const deployments = resolve(import.meta.dirname, "../../deployments");
export const record = decodeRecord(readFileSync(resolve(deployments, `${env.network}.json`), "utf8"));
export const ctx = protocolContext({
  timing: PUBLIC_TIMING,
  builder,
  fetcher: provider,
  networkId: env.networkId,
  params: record.params,
  scripts: deriveScripts(record.params),
  refs: record.refs,
});

const phrases = JSON.parse(readFileSync(process.env.WALLETS_FILE ?? "", "utf8")) as Record<string, { mnemonic: string }>;
export async function wallet(name: string): Promise<MeshWallet> {
  const w = new MeshWallet({
    networkId: env.networkId,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words: phrases[name]!.mnemonic.trim().split(/\s+/) },
  });
  await w.init();
  return w;
}

/** A recorder for one run: `send` signs, submits, waits and saves the hash under its step. */
export function recorder(name: string) {
  const file = resolve(deployments, `${env.network}-${name}.json`);
  let hashes: Record<string, string> = {};
  try {
    hashes = (JSON.parse(readFileSync(file, "utf8")) as { steps: Record<string, string> }).steps;
  } catch {
    // a first run
  }
  const send = async (step: string, built: BuiltTx, who: MeshWallet) => {
    await built.sign();
    await built.submit();
    await waitForTx(provider, built.txHash, await who.getChangeAddress());
    hashes[step] = built.txHash;
    writeFileSync(file, JSON.stringify({ network: env.network, steps: hashes }, null, 2) + "\n");
    console.log(`${step}: ${built.txHash}`);
  };
  return { send, hashes };
}

export const until = async (time: number, why: string) => {
  console.log(`waiting for ${why}`);
  while ((await chainNow(provider)) < time) await new Promise((r) => setTimeout(r, 5_000));
};
