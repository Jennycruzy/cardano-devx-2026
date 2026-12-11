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
