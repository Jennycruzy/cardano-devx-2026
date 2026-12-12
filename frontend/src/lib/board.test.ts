import { describe, expect, it } from "vitest";
import { inFilter } from "./board";

describe("board filters", () => {
  it("keeps questions nobody answered in time off the default view", () => {
    expect(inFilter("all", "lapsed")).toBe(false);
    expect(inFilter("all", "waiting")).toBe(true);
    expect(inFilter("all", "court-voting")).toBe(true);
  });
  it("keeps them reachable under their own filter", () => {
    expect(inFilter("lapsed", "lapsed")).toBe(true);
    expect(inFilter("lapsed", "waiting")).toBe(false);
  });
  it("sorts the other filters as before", () => {
    expect(inFilter("answer", "answerable")).toBe(true);
    expect(inFilter("challenge", "closable")).toBe(true);
    expect(inFilter("court", "court-tally")).toBe(true);
    expect(inFilter("court", "final")).toBe(false);
  });
});
