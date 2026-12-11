import { pubKeyAddress, serializeAddressObj } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { withLedgerMinimum } from "./court.js";
import { MIN_PAYOUT, payout } from "./questions.js";

const address = serializeAddressObj(pubKeyAddress("0a".repeat(28)), 0);
const lovelaceOf = (part: unknown) => BigInt((part as { output: { amount: { coin: string } } }).output.amount.coin);

describe("payouts", () => {
  it("a due below the ledger minimum is topped up", () => {
    expect(lovelaceOf(payout(address, 500_000n, "aa"))).toBe(MIN_PAYOUT);
  });

  it("a due at or above it is paid as owed", () => {
    expect(lovelaceOf(payout(address, MIN_PAYOUT, "aa"))).toBe(MIN_PAYOUT);
    expect(lovelaceOf(payout(address, 7_000_000n, "aa"))).toBe(7_000_000n);
  });
});

describe("sizing the poll output", () => {
  const poll = { kind: "output", label: "proposal", output: { amount: { coin: "2000000", multiasset: {} } } };

  it("drops the fixed 2 ada from the poll output", () => {
    const [out] = withLedgerMinimum([poll], "aa") as unknown as { output: { amount: Record<string, unknown> } }[];
    expect(out!.output.amount).not.toHaveProperty("coin");
  });

  it("refuses when there is no poll output to size, or more than one", () => {
    expect(() => withLedgerMinimum([{ kind: "output", label: "other" }], "aa")).toThrow(/found 0/);
    expect(() => withLedgerMinimum([poll, poll], "aa")).toThrow(/found 2/);
  });
});
