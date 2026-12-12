import { describe, expect, it } from "vitest";
import { FaucetLedger } from "../src/lib/faucetRules";
import { handleFaucet, type FaucetDeps } from "../api/_core";

const addr = "addr_test1" + "q".repeat(98);
const mk = (over: Partial<FaucetDeps> = {}) => {
  const sent: string[] = [];
  const deps: FaucetDeps = {
    ledger: new FaucetLedger(),
    now: () => 1_800_000_000_000,
    holdsFunds: async () => false,
    send: async (a) => (sent.push(a), { txHash: "ab".repeat(32), lovelace: "60000000" }),
    ...over,
  };
  return { deps, sent };
};
const post = (address: unknown, ip = "1.2.3.4") => ({ method: "POST", address, ip });

describe("faucet handler", () => {
  it("sends to a new address", async () => {
    const { deps, sent } = mk();
    const r = await handleFaucet(post(addr), deps);
    expect(r.status).toBe(200);
    expect(sent).toEqual([addr]);
  });
  it("refuses anything but POST", async () => {
    const r = await handleFaucet({ method: "GET", address: addr, ip: "i" }, mk().deps);
    expect(r.status).toBe(405);
  });
  it("refuses a bad address without looking at the chain", async () => {
    let looked = false;
    const { deps } = mk({ holdsFunds: async () => ((looked = true), false) });
    const r = await handleFaucet(post("nonsense"), deps);
    expect(r.status).toBe(400);
    expect(looked).toBe(false);
  });
  it("refuses an address that already holds funds, and sends nothing", async () => {
    const { deps, sent } = mk({ holdsFunds: async () => true });
    const r = await handleFaucet(post(addr), deps);
    expect(r.status).toBe(409);
    expect(sent).toEqual([]);
  });
  it("refuses a second request for the same address", async () => {
    const { deps, sent } = mk();
    await handleFaucet(post(addr), deps);
    const r = await handleFaucet(post(addr, "9.9.9.9"), deps);
    expect(r.status).toBe(429);
    expect(r.headers?.["retry-after"]).toBeDefined();
    expect(sent).toHaveLength(1);
  });
  it("limits a network address", async () => {
    const { deps, sent } = mk();
    const addrs = ["q", "p", "z", "r"].map((c) => "addr_test1" + c.repeat(98));
    const out = [];
    for (const a of addrs) out.push((await handleFaucet(post(a), deps)).status);
    expect(out).toEqual([200, 200, 200, 429]);
    expect(sent).toHaveLength(3);
  });
  it("reports a failed send without hiding the cause", async () => {
    const { deps } = mk({ send: async () => { throw new Error("pool empty"); } });
    const r = await handleFaucet(post(addr), deps);
    expect(r.status).toBe(502);
    expect(String(r.body.message)).toContain("pool empty");
    // the failed attempt does not use up the address's one grant
    const again = await handleFaucet(post(addr), { ...deps, send: async () => ({ txHash: "cd".repeat(32), lovelace: "60000000" }) });
    expect(again.status).toBe(200);
  });
});

describe("the daily court stake cap", () => {
  const withCourt = (over: Partial<FaucetDeps> = {}) => {
    const calls: boolean[] = [];
    const ledger = new FaucetLedger({ perAddressMs: 86_400_000, perIpMax: 50, perIpMs: 3_600_000, courtPerDayMax: 600, courtDayMs: 86_400_000 });
    const deps: FaucetDeps = {
      ledger,
      now: () => 1_800_000_000_000,
      holdsFunds: async () => false,
      send: async (_a, court) => (calls.push(court), { txHash: "ab".repeat(32), lovelace: "1" }),
      courtAmount: 300,
      ...over,
    };
    return { deps, calls, ledger };
  };
  const fresh = (i: number) => "addr_test1q" + "acdefghjkm"[i]! + "q".repeat(95);

  it("gives court stake to the first claims of the day and test ADA only after that", async () => {
    const { deps, calls } = withCourt();
    const replies = [];
    for (let i = 0; i < 4; i++) replies.push(await handleFaucet({ method: "POST", address: fresh(i), ip: String(i) }, deps));
    expect(calls).toEqual([true, true, false, false]);
    expect(replies[2]!.body.courtNote).toMatch(/used up/);
    expect(replies[0]!.body.courtNote).toBeUndefined();
  });

  it("starts a new day with a fresh allowance", async () => {
    let t = 1_800_000_000_000;
    const { deps, calls } = withCourt({ now: () => t });
    for (let i = 0; i < 3; i++) await handleFaucet({ method: "POST", address: fresh(i), ip: String(i) }, deps);
    t += 86_400_001;
    await handleFaucet({ method: "POST", address: fresh(9), ip: "9" }, deps);
    expect(calls).toEqual([true, true, false, true]);
  });

  it("gives the allowance back when the send fails", async () => {
    let fail = true;
    const { deps, calls } = withCourt({ send: async (_a, court) => { if (fail) throw new Error("no"); calls2.push(court); return { txHash: "ab".repeat(32), lovelace: "1" }; } });
    const calls2: boolean[] = [];
    void calls;
    await handleFaucet({ method: "POST", address: fresh(1), ip: "1" }, deps);
    await handleFaucet({ method: "POST", address: fresh(2), ip: "2" }, deps);
    fail = false;
    await handleFaucet({ method: "POST", address: fresh(3), ip: "3" }, deps);
    await handleFaucet({ method: "POST", address: fresh(4), ip: "4" }, deps);
    expect(calls2).toEqual([true, true]);
  });

  it("keeps the ledger across a restart", () => {
    const a = new FaucetLedger();
    a.recordCourt(300, 1000);
    a.record(addr, "1.1.1.1", 1000);
    const b = new FaucetLedger();
    b.restore(JSON.parse(JSON.stringify(a.snapshot())));
    expect(b.courtAvailable(1300, 2000)).toBe(false);
    expect(b.evaluate({ address: addr, ip: "1.1.1.1", now: 2000, holdsFunds: false })).toMatchObject({ ok: false, reason: "address-limit" });
  });
});
