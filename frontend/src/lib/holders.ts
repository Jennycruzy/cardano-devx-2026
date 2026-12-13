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
  /** Held by the addresses named as unspendable. */
  locked: bigint;
  /** Held by the addresses named as pooled: a script that holds many owners' tokens, such as the court stake script. */
  pooled: bigint;
  /** The largest single holder outside the unspendable and the pooled addresses. */
  largestVoting: Holder | undefined;
  /** Its share of the whole supply and of the supply outside the unspendable addresses, in percent. */
  largestVotingOfSupply: number;
  largestVotingOfVoting: number;
};

/** Add up the rows of one address, rank them, and give each its share of the total supply held. */
export function holderShares(rows: HolderRow[], top = 8, unspendable: string[] = [], pooledAt: string[] = []): Holders {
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
  const locked = ranked.filter((h) => unspendable.includes(h.address)).reduce((a, h) => a + h.quantity, 0n);
  const pooled = ranked.filter((h) => pooledAt.includes(h.address)).reduce((a, h) => a + h.quantity, 0n);
  const largestVoting = ranked.find((h) => !unspendable.includes(h.address) && !pooledAt.includes(h.address));
  const pct = (q: bigint, of: bigint) => (of === 0n ? 0 : Number((q * 10000n) / of) / 100);
  return {
    total,
    count: ranked.length,
    top: ranked.slice(0, top),
    largest: ranked[0]?.percent ?? 0,
    locked,
    pooled,
    largestVoting,
    largestVotingOfSupply: largestVoting ? pct(largestVoting.quantity, total) : 0,
    largestVotingOfVoting: largestVoting ? pct(largestVoting.quantity, total - locked) : 0,
  };
}
