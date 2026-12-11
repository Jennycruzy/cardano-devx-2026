import { describe, expect, it } from "vitest";
import { stakeWeights } from "./weight";

describe("voting weight", () => {
  it("groups positions by owner and ranks them by what they stake", () => {
    const w = stakeWeights([
      { owner: "a", stake: 100n },
      { owner: "b", stake: 300n },
      { owner: "a", stake: 600n },
    ]);
    expect(w.total).toBe(1000n);
    expect(w.owners.map((o) => [o.owner, o.stake, o.positions])).toEqual([["a", 700n, 2], ["b", 300n, 1]]);
    expect(w.largest).toBe(70);
  });
  it("ignores empty positions and is empty when nothing is staked", () => {
    expect(stakeWeights([{ owner: "a", stake: 0n }])).toEqual({ total: 0n, owners: [], largest: 0 });
  });
});
