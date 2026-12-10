import { describe, expect, it } from "vitest";

import { assertTermsNameOurEffects } from "./deploy.js";
import type { Terms } from "./data.js";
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

describe("terms and effects", () => {
  const scripts = deriveScripts(params);
  const terms = {
    effectYes: scripts.effects.yes.hash,
    effectNo: scripts.effects.no.hash,
    effectVoid: scripts.effects.void.hash,
  } as Terms;

  it("accepts the derived effects", () => {
    expect(() => assertTermsNameOurEffects(terms, scripts)).not.toThrow();
  });

  it.each(["effectYes", "effectNo", "effectVoid"] as const)("refuses a wrong %s", (field) => {
    expect(() => assertTermsNameOurEffects({ ...terms, [field]: "ff".repeat(28) }, scripts)).toThrow(field);
  });

  it("refuses effects that are swapped between verdicts", () => {
    expect(() =>
      assertTermsNameOurEffects({ ...terms, effectYes: terms.effectNo, effectNo: terms.effectYes }, scripts),
    ).toThrow();
  });
});
