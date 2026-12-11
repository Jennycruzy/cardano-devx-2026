import { describe, expect, it, vi } from "vitest";
import handler from "../api/koios/[...path]";
import { koiosTarget } from "../api/koios/_forward";

describe("koios pass-through", () => {
  it("forwards reads and keeps the query", () => {
    expect(koiosTarget("/api/koios/tip")).toBe("https://preprod.koios.rest/api/v1/tip");
    expect(koiosTarget("/api/koios/asset_txs?_asset_policy=ab&_history=false")).toBe("https://preprod.koios.rest/api/v1/asset_txs?_asset_policy=ab&_history=false");
  });
  it("forwards a submit", () => {
    expect(koiosTarget("/api/koios/submittx")).not.toBeNull();
  });
  it("refuses anything else, including path tricks", () => {
    expect(koiosTarget("/api/koios/")).toBeNull();
    expect(koiosTarget("/api/koios/admin")).toBeNull();
    expect(koiosTarget("/api/koios/../tip")).toBeNull();
    expect(koiosTarget("/api/koios/tip/extra")).toBeNull();
    expect(koiosTarget("/api/other/tip")).toBeNull();
  });
});

describe("shared reads", () => {
  const call = async (url: string, method = "POST", body = "{}") => {
    const out: { status?: number } = {};
    const req = Object.assign((async function* () { yield new TextEncoder().encode(body); })(), { method, url, headers: {} });
    const res = { status: (n: number) => ((out.status = n), res), send: () => undefined, setHeader: () => undefined };
    await handler(req as never, res as never);
    return out.status;
  };
  it("sends one upstream request for the same read, and never caches a submit", async () => {
    const fetchMock = vi.fn(async () => new Response("[]", { status: 200, headers: { "content-type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);
    await call("/api/koios/address_utxos", "POST", '{"a":1}');
    await call("/api/koios/address_utxos", "POST", '{"a":1}');
    await call("/api/koios/address_utxos", "POST", '{"a":2}');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await call("/api/koios/submittx");
    await call("/api/koios/submittx");
    expect(fetchMock).toHaveBeenCalledTimes(4);
    vi.unstubAllGlobals();
  });
});
