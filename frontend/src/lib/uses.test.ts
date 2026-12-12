import { describe, expect, it } from "vitest";

import { loadUses, parseUses, rowsFor } from "./uses";

const sample = JSON.stringify({
  network: "preprod",
  questions: { vesting: { id: "aa", text: "Is it?", askTx: "t0" }, protection: { id: "bb", text: "Is it still?", askTx: "t9" } },
  authority: { yes: "y", no: "n", void: "v" },
  vestingAddress: "addr_test1v",
  protection: { hash: "h", address: "addr_test1p" },
  steps: { "register-authority": "t1", "lock-vesting-yes": "t2", "lock-protection-yes": "t3", "settle-protection-yes": "t4", "claim-vesting": "t5" },
  rejected: [{ what: "claim before the question is settled", reason: "script evaluation failed" }],
});

describe("the consumers record", () => {
  it("reads a whole record", () => {
    expect(parseUses(sample)?.questions.vesting.id).toBe("aa");
    expect(parseUses(sample)?.questions.protection.id).toBe("bb");
  });
  it("gives nothing for a missing or broken one", () => {
    expect(parseUses(undefined)).toBeUndefined();
    expect(parseUses("{")).toBeUndefined();
    expect(parseUses(JSON.stringify({ steps: {} }))).toBeUndefined();
  });
  it("finds the record of a network by file name", () => {
    expect(loadUses("preprod", { "../x/preprod-consumers.json": sample })?.protection.hash).toBe("h");
    expect(loadUses("preview", { "../x/preprod-consumers.json": sample })).toBeUndefined();
  });
  it("splits the transactions by contract", () => {
    const uses = parseUses(sample)!;
    expect(rowsFor(uses, "vesting").map((r) => r.hash)).toEqual(["t1", "t2", "t5"]);
    expect(rowsFor(uses, "protection").map((r) => r.hash)).toEqual(["t3", "t4"]);
  });
});
