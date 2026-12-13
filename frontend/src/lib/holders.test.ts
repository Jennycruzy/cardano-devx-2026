import { describe, expect, it } from "vitest";
import { holderShares } from "./holders";

describe("who holds the court", () => {
  it("ranks holders and gives the share of the supply held", () => {
    const h = holderShares([
      { payment_address: "b", quantity: "300" },
      { payment_address: "a", quantity: "9000" },
      { payment_address: "c", quantity: "700" },
    ]);
    expect(h.total).toBe(10000n);
    expect(h.count).toBe(3);
    expect(h.top.map((x) => x.address)).toEqual(["a", "c", "b"]);
    expect(h.largest).toBe(90);
    expect(h.top[2]!.percent).toBe(3);
  });
  it("adds the rows of one address and drops empty ones", () => {
    const h = holderShares([
      { payment_address: "a", quantity: "100" },
      { payment_address: "a", quantity: "100" },
      { payment_address: "z", quantity: "0" },
    ]);
    expect(h.count).toBe(1);
    expect(h.top[0]!.quantity).toBe(200n);
    expect(h.largest).toBe(100);
  });
  it("keeps only the top few", () => {
    const rows = Array.from({ length: 12 }, (_, i) => ({ payment_address: `h${i}`, quantity: String(i + 1) }));
    expect(holderShares(rows, 5).top).toHaveLength(5);
    expect(holderShares(rows, 5).count).toBe(12);
  });
  it("is empty when nobody holds any", () => {
    expect(holderShares([])).toEqual({ total: 0n, count: 0, top: [], largest: 0, locked: 0n, pooled: 0n, largestVoting: undefined, largestVotingOfSupply: 0, largestVotingOfVoting: 0 });
  });
  it("sets aside the addresses nobody can spend from, and finds the largest holder that can vote", () => {
    const h = holderShares(
      [
        { payment_address: "burnt", quantity: "9000" },
        { payment_address: "a", quantity: "600" },
        { payment_address: "b", quantity: "400" },
      ],
      8,
      ["burnt"],
    );
    expect(h.largest).toBe(90);
    expect(h.locked).toBe(9000n);
    expect(h.largestVoting?.address).toBe("a");
    expect(h.largestVotingOfSupply).toBe(6);
    expect(h.largestVotingOfVoting).toBe(60);
  });
  it("does not count a script that pools many owners' stake as one holder", () => {
    const h = holderShares(
      [
        { payment_address: "burnt", quantity: "9000" },
        { payment_address: "stake script", quantity: "700" },
        { payment_address: "a", quantity: "200" },
        { payment_address: "b", quantity: "100" },
      ],
      8,
      ["burnt"],
      ["stake script"],
    );
    expect(h.pooled).toBe(700n);
    expect(h.largestVoting?.address).toBe("a");
    expect(h.largestVotingOfVoting).toBe(20);
  });
});
