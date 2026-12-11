/** One holder of the court token, as the chain index lists it. */
export type HolderRow = { payment_address: string; quantity: string };

export type Holder = { address: string; quantity: bigint; percent: number };

export type Holders = {
  total: bigint;
  count: number;
  /** The largest holders first, at most `top` of them. */
  top: Holder[];
  /** The share of the largest holder, in percent; 0 when nobody holds any. */
  largest: number;
};

/** Add up the rows of one address, rank them, and give each its share of the total supply held. */
export function holderShares(rows: HolderRow[], top = 8): Holders {
  const by = new Map<string, bigint>();
  for (const r of rows) {
    const q = BigInt(r.quantity);
    if (q <= 0n) continue;
    by.set(r.payment_address, (by.get(r.payment_address) ?? 0n) + q);
  }
  const total = [...by.values()].reduce((a, b) => a + b, 0n);
  const ranked = [...by.entries()]
    .sort((a, b) => (a[1] === b[1] ? (a[0] < b[0] ? -1 : 1) : a[1] > b[1] ? -1 : 1))
    .map(([address, quantity]) => ({
      address,
      quantity,
      percent: total === 0n ? 0 : Number((quantity * 10000n) / total) / 100,
    }));
  return { total, count: ranked.length, top: ranked.slice(0, top), largest: ranked[0]?.percent ?? 0 };
}
