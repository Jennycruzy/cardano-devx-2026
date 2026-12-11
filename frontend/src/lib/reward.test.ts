import { describe, expect, it } from "vitest";
import { courtWinnings, feeOn, minRewardFor, rewardWorks } from "./reward";

describe("smallest reward", () => {
  it("is 60 ADA at a 2% fee", () => {
    expect(minRewardFor(200)).toBe(60_000_000n);
  });
  it("always gives a fee the script accepts, and one lovelace less does not", () => {
    for (const bps of [50, 100, 150, 200, 333, 1000]) {
      const min = minRewardFor(bps);
      expect(rewardWorks(min, bps)).toBe(true);
      expect(feeOn(min - 1n, bps) >= 1_200_000n).toBe(false);
    }
  });
  it("falls back to a small floor until the fee is known or when there is none", () => {
    expect(minRewardFor(null)).toBe(2_000_000n);
    expect(minRewardFor(0)).toBe(2_000_000n);
  });
});

describe("court winnings", () => {
  it("are both bonds and the reward less the fee", () => {
    expect(courtWinnings(5_000_000n, 70_000_000n, 200)).toBe(78_600_000n);
  });
});
