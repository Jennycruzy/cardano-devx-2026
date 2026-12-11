import { describe, expect, it } from "vitest";
import { paidIn } from "./payout";

const out = (addr: string, value: string, datum: unknown) => ({ payment_addr: { bech32: addr }, value, inline_datum: datum });

describe("what a wallet was paid", () => {
  it("counts outputs with a datum and leaves change out", () => {
    const tx = { tx_hash: "a", tx_timestamp: 1, inputs: [], outputs: [out("me", "4000000", { value: 1 }), out("me", "1423583", null), out("them", "9", { value: 1 })] };
    expect(paidIn(tx, "me")).toBe(4_000_000n);
  });
});

import { vi } from "vitest";
import { txInfo } from "./payout";
describe("tx_info request", () => {
  it("asks for inputs, which the index leaves out by default", async () => {
    const f = vi.fn(async (_u: string, init: RequestInit) => new Response("[]", { status: 200 }));
    vi.stubGlobal("fetch", f);
    await txInfo(["a"], "http://x");
    expect(JSON.parse(String(f.mock.calls[0]![1].body))._inputs).toBe(true);
    vi.unstubAllGlobals();
  });
});
