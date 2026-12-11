// Who was paid, and how much, read back from the chain. A payout of the bet script or the court
// is an output with a datum (the bet's tag, the question's tag); change carries none.

import { KOIOS_URL } from "../config";

type Out = { payment_addr: { bech32: string }; value: string; inline_datum: unknown };
type In = { payment_addr: { bech32: string }; tx_hash: string; tx_index: number };
type Tx = { tx_hash: string; tx_timestamp: number; inputs: In[]; outputs: Out[] };

export type Payout = { hash: string; time: number; received: bigint };

async function koios<T>(path: string, body: unknown, base = KOIOS_URL): Promise<T> {
  const res = await fetch(`${base}/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`the chain index answered ${res.status}`);
  return (await res.json()) as T;
}

export async function txInfo(hashes: string[], base?: string): Promise<Tx[]> {
  if (hashes.length === 0) return [];
  return koios<Tx[]>("tx_info", { _tx_hashes: hashes, _inputs: true }, base);
}

/** What `address` was paid by a transaction through outputs that carry a datum. */
export function paidIn(tx: Tx, address: string): bigint {
  return tx.outputs
    .filter((o) => o.payment_addr.bech32 === address && o.inline_datum !== null && o.inline_datum !== undefined)
    .reduce((n, o) => n + BigInt(o.value), 0n);
}

async function recentTxs(address: string, limit: number, base?: string): Promise<Tx[]> {
  const rows = await koios<{ tx_hash: string }[]>("address_txs", { _addresses: [address], _after_block_height: 0 }, base);
  return txInfo(rows.slice(0, limit).map((r) => r.tx_hash), base);
}

/** The transaction that spent a script output, and what `me` was paid in it; null while it is unspent. */
export async function findSpend(scriptAddress: string, input: { txHash: string; outputIndex: number }, me: string, base?: string): Promise<Payout | null> {
  const tx = (await recentTxs(scriptAddress, 40, base)).find((t) => t.inputs.some((i) => i.tx_hash === input.txHash && i.tx_index === input.outputIndex));
  return tx ? { hash: tx.tx_hash, time: tx.tx_timestamp * 1000, received: paidIn(tx, me) } : null;
}

/** Every transaction of the script that paid `me` something, newest first. */
export async function paymentsTo(scriptAddress: string, me: string, base?: string): Promise<Payout[]> {
  return (await recentTxs(scriptAddress, 60, base))
    .filter((t) => t.inputs.some((i) => i.payment_addr.bech32 === scriptAddress))
    .map((t) => ({ hash: t.tx_hash, time: t.tx_timestamp * 1000, received: paidIn(t, me) }))
    .filter((p) => p.received > 0n)
    .sort((a, b) => b.time - a.time);
}

/** The payout of exactly `expected` lovelace to `me` in one transaction, or null. */
export async function findExactPayout(hash: string, me: string, expected: bigint, base?: string): Promise<Payout | null> {
  const [tx] = await txInfo([hash], base);
  if (!tx) return null;
  const hit = tx.outputs.find((o) => o.payment_addr.bech32 === me && BigInt(o.value) === expected);
  return hit ? { hash, time: tx.tx_timestamp * 1000, received: expected } : null;
}
