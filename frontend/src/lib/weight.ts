/** One stake position of the court: who owns it and how much court token it holds. */
export type PositionRow = { owner: string; stake: bigint };

export type Owner = { owner: string; stake: bigint; positions: number; percent: number };

export type Weights = {
  /** All court token staked in positions. */
  total: bigint;
  /** Owners, the largest first. */
  owners: Owner[];
  /** The share of the largest owner, in percent; 0 when nothing is staked. */
  largest: number;
};

/** Add up the positions of each owner and give each owner's share of the staked total. */
export function stakeWeights(rows: PositionRow[]): Weights {
  const by = new Map<string, { stake: bigint; positions: number }>();
  for (const r of rows) {
    if (r.stake <= 0n) continue;
    const cur = by.get(r.owner) ?? { stake: 0n, positions: 0 };
    by.set(r.owner, { stake: cur.stake + r.stake, positions: cur.positions + 1 });
  }
  const total = [...by.values()].reduce((a, b) => a + b.stake, 0n);
  const owners = [...by.entries()]
    .sort((a, b) => (a[1].stake === b[1].stake ? (a[0] < b[0] ? -1 : 1) : a[1].stake > b[1].stake ? -1 : 1))
    .map(([owner, v]) => ({
      owner,
      stake: v.stake,
      positions: v.positions,
      percent: total === 0n ? 0 : Number((v.stake * 10000n) / total) / 100,
    }));
  return { total, owners, largest: owners[0]?.percent ?? 0 };
}
