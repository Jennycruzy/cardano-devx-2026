// Show the address and balance of the wallet in MNEMONIC.
import { createWalletFromEnv, loadEnv } from "../src/node.js";

const loaded = loadEnv();
if (!loaded.ok) {
  console.error(`missing configuration: ${loaded.missing.join(", ")}`);
  process.exit(1);
}
const { wallet } = await createWalletFromEnv(loaded.env);
const utxos = await wallet.getUtxos();
const lovelace = utxos.reduce((n, u) => n + BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0"), 0n);
console.log(`${await wallet.getChangeAddress()} ${utxos.length} outputs, ${lovelace / 1_000_000n} ada`);
