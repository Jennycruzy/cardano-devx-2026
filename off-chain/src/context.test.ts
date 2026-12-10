import { describe, expect, it } from "vitest";

import { assertTimingFits, LOCAL_TIMING, nowOf, PUBLIC_TIMING, type ProtocolContext } from "./context.js";

const ctxAt = (chainSeconds: number, timing = PUBLIC_TIMING) =>
  ({
    timing,
    fetcher: { fetchBlockInfo: async () => ({ time: chainSeconds }) },
  }) as unknown as ProtocolContext;

describe("transaction lifetimes", () => {
  it("public networks give a dispute at least three minutes", () => {
    expect(PUBLIC_TIMING.disputeTtlMs).toBeGreaterThanOrEqual(180_000);
    expect(PUBLIC_TIMING.answerTtlMs).toBeGreaterThanOrEqual(180_000);
    expect(PUBLIC_TIMING.answerTtlMs).toBeLessThanOrEqual(300_000);
  });

  it("a public network starts from the local clock when the last block is behind it", async () => {
    const behind = Math.floor(Date.now() / 1000) - 120;
    expect(await nowOf(ctxAt(behind))).toBeGreaterThan(behind * 1000 + 100_000);
  });

  it("a local chain starts from its last block", async () => {
    expect(await nowOf(ctxAt(1_000, LOCAL_TIMING))).toBe(1_000_000);
  });

  it("refuses an answer window shorter than three dispute windows", () => {
    const ok = { answerWindow: 3 * PUBLIC_TIMING.disputeTtlMs };
    const court = { draftLength: 3 * PUBLIC_TIMING.disputeTtlMs };
    expect(() => assertTimingFits(PUBLIC_TIMING, ok, court)).not.toThrow();
    expect(() => assertTimingFits(PUBLIC_TIMING, { answerWindow: ok.answerWindow - 1 }, court)).toThrow(/answer window/);
  });

  it("refuses a draft phase shorter than three dispute windows", () => {
    const ok = { answerWindow: 3 * PUBLIC_TIMING.disputeTtlMs };
    expect(() => assertTimingFits(PUBLIC_TIMING, ok, { draftLength: 3 * PUBLIC_TIMING.disputeTtlMs - 1 })).toThrow(/draft phase/);
  });
});
