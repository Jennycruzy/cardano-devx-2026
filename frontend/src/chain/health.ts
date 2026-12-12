/** When the keeper last put a transaction on chain, read from its address through the Koios pass-through. */

export type KeeperHealth = { lastTxAt: number | null; hash: string | null };

/** The newest transaction in a Koios `address_txs` answer, or nulls when there is none. */
export function newestTx(rows: unknown): KeeperHealth {
  if (!Array.isArray(rows)) return { lastTxAt: null, hash: null };
  let best: { t: number; hash: string } | null = null;
  for (const r of rows as { tx_hash?: string; block_time?: number | string }[]) {
    const t = Number(r.block_time);
    if (typeof r.tx_hash === "string" && Number.isFinite(t) && (best === null || t * 1000 > best.t)) best = { t: t * 1000, hash: r.tx_hash };
  }
  return best ? { lastTxAt: best.t, hash: best.hash } : { lastTxAt: null, hash: null };
}

export async function readKeeperHealth(koiosUrl: string, address: string, tipHeight: number): Promise<KeeperHealth> {
  // a day or so of blocks is enough to say whether the keeper is alive
  const res = await fetch(`${koiosUrl}/address_txs`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ _addresses: [address], _after_block_height: Math.max(0, tipHeight - 4000) }),
  });
  if (!res.ok) throw new Error(`Koios answered ${res.status}`);
  return newestTx(await res.json());
}

/** A plain sentence for the replay page. */
export function healthLine(h: KeeperHealth, now: number): { text: string; ok: boolean } {
  if (h.lastTxAt === null) return { text: "The keeper has not sent a transaction in the last day.", ok: false };
  const secs = Math.max(0, Math.round((now - h.lastTxAt) / 1000));
  const ago = secs < 90 ? `${secs} seconds ago` : secs < 5400 ? `${Math.round(secs / 60)} minutes ago` : `${Math.round(secs / 3600)} hours ago`;
  return { text: `The keeper last acted on chain ${ago}.`, ok: secs < 900 };
}
