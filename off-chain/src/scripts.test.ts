import { describe, expect, it } from "vitest";

import { deriveScripts, type ProtocolParams } from "./scripts.js";

const params: ProtocolParams = {
  settingsSeed: { txHash: "01".repeat(32), outputIndex: 0 },
  settingsAuthKeyHash: "02".repeat(28),
  settingsApplyDelay: 86_400_000,
  courtSeed: { txHash: "03".repeat(32), outputIndex: 1 },
  courtToken: { policyId: "04".repeat(28), name: "636f75727400" },
  courtThresholds: { create: 100n, cosign: 50n, accept: 100n, vote: 50n, execute: 150n },
  courtTimings: { draftLength: 10_000, votingLength: 10_000, tallyLength: 10_000 },
};

describe("derived scripts", () => {
  const scripts = deriveScripts(params);

  it("are the same every time", () => {
    expect(deriveScripts(params).answer.hash).toBe(scripts.answer.hash);
  });

  it("give each verdict its own effect", () => {
    const hashes = Object.values(scripts.effects).map((e) => e.hash);
    expect(new Set(hashes).size).toBe(3);
    for (const h of hashes) expect(h).toHaveLength(56);
  });

  it("change with the seeds that make them unique", () => {
    const other = deriveScripts({ ...params, courtSeed: { txHash: "05".repeat(32), outputIndex: 0 } });
    expect(other.gate.hash).not.toBe(scripts.gate.hash);
    expect(other.courtSettings.hash).not.toBe(scripts.courtSettings.hash);
    // the court's scripts, and everything pinned to them, follow
    expect(other.proposal.hash).not.toBe(scripts.proposal.hash);
    expect(other.answer.hash).not.toBe(scripts.answer.hash);
    expect(other.effects.yes.hash).not.toBe(scripts.effects.yes.hash);
  });

  it("do not depend on the court when only our Settings move", () => {
    const other = deriveScripts({ ...params, settingsSeed: { txHash: "06".repeat(32), outputIndex: 0 } });
    expect(other.proposal.hash).toBe(scripts.proposal.hash);
    expect(other.settings.hash).not.toBe(scripts.settings.hash);
    expect(other.answer.hash).not.toBe(scripts.answer.hash);
  });
});
