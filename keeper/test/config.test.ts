import { describe, expect, it } from "vitest";

import { readConfig } from "../src/config.ts";

describe("the configuration", () => {
  it("needs the keeper's phrase and nothing else", () => {
    expect(() => readConfig({})).toThrow(/KEEPER_MNEMONIC/);
    const c = readConfig({ KEEPER_MNEMONIC: "a b c" });
    expect(c.network).toBe("preprod");
    expect(c.tickMs).toBe(60_000);
    expect(c.rewardLovelace).toBe(60_000_000n);
    expect(c.betStakesLovelace).toEqual([10_000_000n, 15_000_000n, 20_000_000n, 25_000_000n]);
    expect(c.plan.leadsMin).toEqual([150, 210, 270]);
    expect(c.mnemonics.asker).toBeUndefined();
  });

  it("reads the bots' phrases and the schedule from the environment", () => {
    const c = readConfig({ KEEPER_MNEMONIC: "k", ASKER_MNEMONIC: "x", ANSWERER_MNEMONIC: "y", REPLAY_MNEMONIC: "z", ASK_LEADS_MIN: "20, 45", ASK_EVERY_MIN: "30", BET_STAKES_ADA: "10, 12.5", ONCE: "1", REPLAY_LEAD_MIN: "12" });
    expect(c.mnemonics).toEqual({ keeper: "k", asker: "x", answerer: "y", replay: "z" });
    expect(c.plan).toEqual({ everyMs: 1_800_000, leadsMin: [20, 45] });
    expect(c.betStakesLovelace).toEqual([10_000_000n, 12_500_000n]);
    expect(c.once).toBe(true);
    expect(c.replayLeadMs).toBe(720_000);
  });

  it("reads each juror's own phrase and price source, and has none by default", () => {
    expect(readConfig({ KEEPER_MNEMONIC: "k" }).jurors).toEqual([]);
    const c = readConfig({ KEEPER_MNEMONIC: "k", JUROR_1_MNEMONIC: "a", JUROR_1_PRICE: "coingecko", JUROR_2_MNEMONIC: "b", JUROR_2_PRICE: "kraken", JUROR_3_MNEMONIC: "c" });
    expect(c.jurors).toEqual([
      { name: "juror-1", mnemonic: "a", price: "coingecko" },
      { name: "juror-2", mnemonic: "b", price: "kraken" },
      { name: "juror-3", mnemonic: "c", price: "both" },
    ]);
    expect(() => readConfig({ KEEPER_MNEMONIC: "k", JUROR_1_MNEMONIC: "a", JUROR_1_PRICE: "oracle" })).toThrow(/JUROR_1_PRICE/);
  });

  it("refuses nonsense", () => {
    expect(() => readConfig({ KEEPER_MNEMONIC: "k", TICK_MS: "-5" })).toThrow(/TICK_MS/);
    expect(() => readConfig({ KEEPER_MNEMONIC: "k", CARDANO_NETWORK: "mainnet" })).toThrow(/CARDANO_NETWORK/);
  });
});
