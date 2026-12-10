import { describe, expect, it } from "vitest";

import type { IFetcher } from "@meshsdk/core";

import { assertEffectsRegistered, assertTermsNameOurEffects } from "./deploy.js";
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

describe("effect registration check", () => {
  const scripts = deriveScripts(params);
  const quick = { attempts: 3, delayMs: 1 };
  const fetcherOf = (fetchAccountInfo: () => Promise<unknown>, fetchTxInfo?: () => Promise<unknown>) =>
    ({ fetchAccountInfo, fetchTxInfo: fetchTxInfo ?? (async () => ({ hash: "tx" })) }) as unknown as IFetcher;

  it("passes when every credential is active", async () => {
    await expect(
      assertEffectsRegistered(fetcherOf(async () => ({ active: true })), 0, scripts, "tx", quick),
    ).resolves.toBeUndefined();
  });

  it("fails when the account is not found, after asking again", async () => {
    let calls = 0;
    const fetcher = fetcherOf(async () => {
      calls++;
      throw new Error("404 Not Found");
    });
    await expect(assertEffectsRegistered(fetcher, 0, scripts, "tx", quick)).rejects.toThrow(/not registered/);
    expect(calls).toBe(3);
  });

  it("waits for a registration that lands late", async () => {
    let calls = 0;
    // each credential shows up on its third look
    await expect(
      assertEffectsRegistered(fetcherOf(async () => ({ active: ++calls % 3 === 0 })), 0, scripts, "tx", quick),
    ).resolves.toBeUndefined();
    await expect(
      assertEffectsRegistered(fetcherOf(async () => ({ active: ++calls % 4 === 0 })), 0, scripts, "tx", quick),
    ).rejects.toThrow(/not registered/);
  });

  it("fails on any other error", async () => {
    const fetcher = fetcherOf(async () => {
      throw new Error("connection reset");
    });
    await expect(assertEffectsRegistered(fetcher, 0, scripts, "tx", quick)).rejects.toThrow(/connection reset/);
  });

  it("excuses only a provider that says it has no stake accounts, and then wants the registration on chain", async () => {
    const unsupported = async () => {
      throw new Error("unsupported");
    };
    await expect(assertEffectsRegistered(fetcherOf(unsupported), 0, scripts, "tx", quick)).resolves.toBeUndefined();
    const missing = async () => {
      throw new Error("404 not found");
    };
    await expect(assertEffectsRegistered(fetcherOf(unsupported, missing), 0, scripts, "tx", quick)).rejects.toThrow(/not on chain/);
  });
});
