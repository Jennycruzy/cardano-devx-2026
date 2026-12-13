import { describe, expect, it } from "vitest";

import { PUBLIC_TIMING, type ProtocolContext } from "./context.js";
import { disputeUntil } from "./court.js";

// one-second slots starting at zero, as on preprod
const ctx = {
  timing: PUBLIC_TIMING,
  builder: { slotAt: (t: number) => Math.floor(t / 1000), timeAt: (s: number) => s * 1000 },
} as unknown as ProtocolContext;

const END = 1_000_000_000;

describe("how long a challenge stays valid", () => {
  it("runs for the dispute window when the challenge window has longer left", () => {
    const now = END - 600_000;
    expect(disputeUntil(ctx, now, END)).toBe(now + PUBLIC_TIMING.disputeTtlMs);
  });

  it("stops at the last slot before the window shuts when less than the dispute window is left", () => {
    // the validator takes a challenge only if its upper bound is strictly before the window's end
    for (const left of [179_000, 120_000, 90_500, 60_000]) {
      const until = disputeUntil(ctx, END - left, END);
      expect(until).toBeLessThan(END);
      expect(until).toBe(END - 1000);
      expect(until).toBeGreaterThan(END - left);
    }
  });

  it("rounds down to a slot start that is still before the window's end", () => {
    const end = END + 400; // a window end inside a slot
    expect(disputeUntil(ctx, end - 100_000, end)).toBe(END);
  });

  it("is refused with plain words when too little time is left for a block", () => {
    expect(() => disputeUntil(ctx, END - 59_999, END)).toThrow(/too late to challenge: the challenge window shuts in 60 s/);
    expect(() => disputeUntil(ctx, END + 5_000, END)).toThrow(/shuts in 0 s/);
  });

  it("takes the earlier of the two near the switch", () => {
    expect(disputeUntil(ctx, END - 180_001, END)).toBe(END - 1000);
    expect(disputeUntil(ctx, END - 181_000, END)).toBe(END - 1000);
    expect(disputeUntil(ctx, END - 181_500, END)).toBe(END - 2000);
  });
});
