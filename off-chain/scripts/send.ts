// Send ada from the wallet in MNEMONIC to one or more addresses, or split it
// into several outputs of its own.
//
//   npm run send -- <address>:<ada> [<address>:<ada> ...]
//   npm run send -- self:<ada>x<count>
//
// Uses the same environment as the other scripts.

import { output, TxBuilder } from "@meshsdk/core";

import { createWalletFromEnv, loadEnv, resolveNetwork, waitForTx } from "../src/node.js";

const loaded = loadEnv();
if (!loaded.ok) {
  console.error(`missing configuration: ${loaded.missing.join(", ")}`);
  process.exit(1);
}
const { wallet, provider } = await createWalletFromEnv(loaded.env);
const builder = new TxBuilder({ network: await resolveNetwork(loaded.env, provider), provider });
const own = await wallet.getChangeAddress();

const outputs: { address: string; lovelace: bigint }[] = [];
for (const arg of process.argv.slice(2)) {
  const [who, amount] = arg.split(":");
  const [ada, count] = (amount ?? "").split("x");
  if (who === undefined || !ada) throw new Error(`not understood: ${arg}`);
  for (let i = 0; i < Number(count ?? "1"); i++) {
    outputs.push({ address: who === "self" ? own : who, lovelace: BigInt(Math.round(Number(ada) * 1_000_000)) });
  }
}
if (outputs.length === 0) throw new Error("nothing to send");

const built = await builder.build(
  outputs.map((o) => output({ label: "payment", address: o.address, value: { lovelace: o.lovelace } })),
  { payer: wallet },
);
await built.sign();
await built.submit();
await waitForTx(provider, built.txHash, own);
console.log(`sent: ${built.txHash}`);
