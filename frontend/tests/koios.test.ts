import { describe, expect, it } from "vitest";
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
