import { describe, expect, it } from "vitest";
import { isRealSource, isTestRun } from "./testRuns";

describe("test runs", () => {
  it("are told from real questions", () => {
    expect(isTestRun("Is the sky green at noon on a clear day?")).toBe(true);
    expect(isTestRun("Is the grass green at noon on a sunny day?")).toBe(true);
    expect(isTestRun("Is this smoke run still on the preprod network?")).toBe(true);
    expect(isTestRun("Is the ADA/USD price on CoinGecko at or above 0.1249 USD at 09:40 UTC on 2026-12-11?")).toBe(false);
  });
  it("real-source questions name a price or a block", () => {
    expect(isRealSource("Demo: faked result — Was Cardano preprod block 5516150 created at or before 09:53 UTC on 2026-12-11?")).toBe(true);
    expect(isRealSource("Is the sky green at noon on a clear day?")).toBe(false);
  });
});
