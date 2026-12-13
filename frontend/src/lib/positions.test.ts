import { describe, expect, it } from "vitest";
import { CLAIM_DISPUTE, CLAIM_VOTE } from "@off/court-token";
import { courtReady, isFree, pickFor, pickForVote, positionsToLock } from "./positions";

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

describe("court readiness", () => {
  const need = { create: 100n, vote: 50n };
  it("is not ready to challenge with no position, or with only one", () => {
    expect(courtReady([], need, 0)).toEqual({ challenge: false, vote: false });
    expect(courtReady([pos(100n)], need, 0)).toEqual({ challenge: false, vote: true });
  });
  it("is ready to challenge and vote once two positions are free", () => {
    expect(courtReady([pos(100n), pos(200n)], need, 0)).toEqual({ challenge: true, vote: true });
  });
  it("does not count a position that is locked by a running court", () => {
    expect(courtReady([pos(100n), pos(200n, 900)], need, 500).challenge).toBe(false);
  });
});

describe("what one press of Lock court stake makes", () => {
  const t = { create: 100n, vote: 100n };
  it("both positions for a new wallet, so it can challenge and then vote", () => {
    expect(positionsToLock([], t)).toEqual([CLAIM_DISPUTE, CLAIM_VOTE]);
  });
  it("only the one that is missing", () => {
    expect(positionsToLock([{ stake: CLAIM_DISPUTE }], t)).toEqual([CLAIM_VOTE]);
    expect(positionsToLock([{ stake: CLAIM_DISPUTE }, { stake: CLAIM_VOTE }], t)).toEqual([]);
  });
});
