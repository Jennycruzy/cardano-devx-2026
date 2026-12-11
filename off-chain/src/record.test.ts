import { describe, expect, it } from "vitest";

import { decodeRecord, encodeRecord, type DeploymentRecord } from "./record.js";

const record: DeploymentRecord = {
  network: "preprod",
  params: {
    settingsSeed: { txHash: "01".repeat(32), outputIndex: 0 },
    settingsAuthKeyHash: "02".repeat(28),
    settingsApplyDelay: 86_400_000,
    courtSeed: { txHash: "03".repeat(32), outputIndex: 1 },
    courtToken: { policyId: "04".repeat(28), name: "74434f555254" },
    courtThresholds: { create: 100n, cosign: 50n, accept: 100n, vote: 50n, execute: 150n },
    courtTimings: { draftLength: 300_000, votingLength: 180_000, tallyLength: 120_000 },
  },
  courtToken: { seed: { txHash: "05".repeat(32), outputIndex: 2 }, cap: 1_000_000n },
  steps: { "register-gate": "06".repeat(32) },
  refs: { [("07").repeat(28)]: { txHash: "08".repeat(32), outputIndex: 0 } },
};

describe("a saved deployment", () => {
  it("reads back exactly as it was written", () => {
    expect(decodeRecord(encodeRecord(record))).toEqual(record);
  });

  it("refuses text that is not a record", () => {
    expect(() => decodeRecord("{}")).toThrow("not a deployment record");
  });
});
