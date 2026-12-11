import { describe, expect, it } from "vitest";
import { isFree, pickFor, pickForVote } from "./positions";

const pos = (stake: bigint, ...unlock: number[]) => ({ stake, datum: { locks: unlock.map((unlockTime) => ({ unlockTime })) } });

describe("court positions", () => {
  const small = pos(100n);
  const big = pos(200n);
  it("challenges with the smallest position that is enough", () => {
    expect(pickFor([big, small], 100n, 0)).toBe(small);
  });
  it("votes with the biggest free position", () => {
    expect(pickForVote([small, big], 50n, 0)).toBe(big);
  });
  it("skips a position that is locked by another vote", () => {
    const locked = pos(200n, 500);
    expect(isFree(locked, 400)).toBe(false);
    expect(isFree(locked, 500)).toBe(true);
    expect(pickForVote([small, locked], 50n, 400)).toBe(small);
  });
  it("keeps the challenge position out of the vote", () => {
    expect(pickFor([small, big], 50n, 0, small)).toBe(big);
  });
  it("finds nothing when no position is big enough", () => {
    expect(pickFor([small], 150n, 0)).toBeUndefined();
  });
});
