// Send court tokens to the address of the script that has no spending path, so
// they can never be spent or voted with again, and record the transaction.
//
//   npm run lock-court-token -- <amount>          (prints the plan, sends nothing)
//   npm run lock-court-token -- <amount> --send
//
// Uses the same environment as the other scripts (MNEMONIC, CARDANO_NETWORK,
// CHAIN_PROVIDER=koios). The record is written to deployments/<network>-court-lock.json.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { output, TxBuilder } from "@meshsdk/core";

import { lockedForeverScript } from "../src/court-token.js";
import { createWalletFromEnv, loadEnv, resolveNetwork, waitForTx } from "../src/node.js";
import { decodeRecord } from "../src/record.js";
import { addressOf } from "../src/scripts.js";

const loaded = loadEnv();
if (!loaded.ok) {
  console.error(`missing configuration: ${loaded.missing.join(", ")}`);
  process.exit(1);
}
const amount = BigInt(process.argv[2] ?? "0");
if (amount <= 0n) throw new Error("give the amount of court tokens to lock");
const send = process.argv.includes("--send");

const dir = resolve(import.meta.dirname, "../../deployments");
const record = decodeRecord(readFileSync(resolve(dir, `${loaded.env.network}.json`), "utf8"));
const unit = record.params.courtToken.policyId + record.params.courtToken.name;
const locked = lockedForeverScript();
const address = addressOf(locked, loaded.env.networkId);

const { wallet, provider } = await createWalletFromEnv(loaded.env);
const own = await wallet.getChangeAddress();
const held = BigInt((await wallet.getBalance()).find((a) => a.unit === unit)?.quantity ?? "0");
const ada = BigInt((await wallet.getBalance()).find((a) => a.unit === "lovelace")?.quantity ?? "0") / 1_000_000n;
console.log(`script ${locked.hash}\naddress ${address}\nthis wallet holds ${held} of the court token and ${ada} ADA; locking ${amount}`);
if (amount > held) throw new Error("the wallet holds less than that");
if (!send) process.exit(0);

const builder = new TxBuilder({ network: await resolveNetwork(loaded.env, provider), provider });
const built = await builder.build(
  [output({ label: "locked", address, value: { lovelace: 2_000_000n, [unit]: amount } })],
  { payer: wallet },
);
await built.sign();
await built.submit();
await waitForTx(provider, built.txHash, own);
console.log(`locked: ${built.txHash}`);

const file = resolve(dir, `${loaded.env.network}-court-lock.json`);
mkdirSync(dirname(file), { recursive: true });
writeFileSync(
  file,
  JSON.stringify(
    {
      network: loaded.env.network,
      lockedForever: { hash: locked.hash, address },
      courtToken: record.params.courtToken,
      amount: amount.toString(),
      keptByTheSender: (held - amount).toString(),
      steps: { "lock-court-token": built.txHash },
    },
    null,
    2,
  ) + "\n",
);
