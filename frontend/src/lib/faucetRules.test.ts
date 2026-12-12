import { describe, expect, it } from "vitest";
import { DEFAULT_LIMITS, FaucetLedger, isTestAddress } from "./faucetRules";

const a1 = "addr_test1" + "q".repeat(98);
const a2 = "addr_test1" + "p".repeat(98);
const a3 = "addr_test1" + "z".repeat(98);
const a4 = "addr_test1" + "r".repeat(98);
const now = 1_800_000_000_000;

describe("faucet rules", () => {
  it("accepts a fresh preprod address", () => {
    expect(new FaucetLedger().evaluate({ address: a1, ip: "1.1.1.1", now, holdsFunds: false })).toEqual({ ok: true });
  });
  it("refuses mainnet and malformed addresses", () => {
    expect(isTestAddress("addr1qxyz")).toBe(false);
    const r = new FaucetLedger().evaluate({ address: "addr1" + "q".repeat(98), ip: "i", now, holdsFunds: false });
    expect(r).toMatchObject({ ok: false, reason: "bad-address" });
  });
  it("refuses an address that already holds funds", () => {
    const r = new FaucetLedger().evaluate({ address: a1, ip: "i", now, holdsFunds: true });
    expect(r).toMatchObject({ ok: false, reason: "already-funded" });
  });
  it("sends to an address once a day", () => {
    const l = new FaucetLedger();
    l.record(a1, "i", now);
    const r = l.evaluate({ address: a1, ip: "other", now: now + 1000, holdsFunds: false });
    expect(r).toMatchObject({ ok: false, reason: "address-limit" });
    expect(l.evaluate({ address: a1, ip: "other", now: now + DEFAULT_LIMITS.perAddressMs + 1, holdsFunds: false }).ok).toBe(true);
  });
  it("limits one network address", () => {
    const l = new FaucetLedger({ perAddressMs: 1e9, perIpMax: 2, perIpMs: 60_000, courtPerDayMax: 600, courtDayMs: 86_400_000 });
    l.record(a1, "ip", now);
    l.record(a2, "ip", now + 10);
    const r = l.evaluate({ address: a3, ip: "ip", now: now + 20, holdsFunds: false });
    expect(r).toMatchObject({ ok: false, reason: "ip-limit" });
    expect(l.evaluate({ address: a3, ip: "elsewhere", now: now + 20, holdsFunds: false }).ok).toBe(true);
    expect(l.evaluate({ address: a4, ip: "ip", now: now + 61_000, holdsFunds: false }).ok).toBe(true);
  });
});
