import { describe, expect, it } from "vitest";
import { healthLine, newestTx } from "./health";

describe("keeper health", () => {
  it("takes the newest transaction", () => {
    const h = newestTx([{ tx_hash: "a", block_time: 100 }, { tx_hash: "b", block_time: 300 }, { tx_hash: "c", block_time: 200 }]);
    expect(h).toEqual({ lastTxAt: 300_000, hash: "b" });
  });
  it("says so when there is none or the answer is odd", () => {
    expect(newestTx([]).lastTxAt).toBeNull();
    expect(newestTx({ error: "x" }).lastTxAt).toBeNull();
    expect(healthLine(newestTx([]), 0).ok).toBe(false);
  });
  it("calls a recent step alive and an old one not", () => {
    expect(healthLine({ lastTxAt: 1_000_000, hash: "a" }, 1_000_000 + 120_000)).toEqual({ text: "The keeper last acted on chain 2 minutes ago.", ok: true });
    expect(healthLine({ lastTxAt: 1_000_000, hash: "a" }, 1_000_000 + 3 * 3600_000).ok).toBe(false);
  });
});
