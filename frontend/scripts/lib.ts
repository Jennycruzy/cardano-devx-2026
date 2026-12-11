// What the live scripts share: the connection (public Koios, read directly),
// the deployment record, the wallets (read from WALLETS_FILE, never copied
// anywhere) and a recorder that saves each transaction hash as it lands.

import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { MeshWallet, type BuiltTx } from "@meshsdk/core";

import { parseDeployment } from "../src/chain/deployment";
import { makeProtocol } from "../src/chain/protocol";
import { makeDirectProvider } from "../src/chain/provider";
import { confirm } from "../src/chain/tx";

const root = resolve(import.meta.dirname, "../..");
export const deployment = parseDeployment(readFileSync(resolve(root, "deployments/preprod.json"), "utf8"));
export const provider = makeDirectProvider();
export const protocol = makeProtocol(deployment, provider);
export const { ctx, market } = protocol;

const phrases = JSON.parse(readFileSync(process.env.WALLETS_FILE ?? "", "utf8")) as Record<string, { mnemonic: string }>;
export async function wallet(name: string): Promise<MeshWallet> {
  const w = new MeshWallet({
    networkId: 0,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words: phrases[name]!.mnemonic.trim().split(/\s+/) },
  });
  await w.init();
  return w;
}

export async function send(built: BuiltTx, step: string, file?: string): Promise<string> {
  await built.sign();
  await built.submit();
  await confirm(provider, built.txHash);
  console.log(`${step}: ${built.txHash}`);
  if (file) {
    let record: { network: string; steps: Record<string, string> } = { network: "preprod", steps: {} };
    try { record = JSON.parse(readFileSync(file, "utf8")); } catch { /* first write */ }
    record.steps[step] = built.txHash;
    writeFileSync(file, JSON.stringify(record, null, 2) + "\n");
  }
  return built.txHash;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const chainTime = async () => Number((await provider.get("blocks/latest")).time) * 1000;
export async function until(time: number, why: string) {
  console.log(`waiting for ${why}`);
  while ((await chainTime()) < time) await sleep(5000);
}
