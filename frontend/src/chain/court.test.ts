import { describe, expect, it } from "vitest";
import { pickDecision } from "./court";

describe("the transaction where the court decided", () => {
  it("is the last poll transaction before the one that settled the question", () => {
    expect(pickDecision(["open", "accept", "end-voting", "tally", "settle"], "open", "settle")).toBe("tally");
  });
  it("is nothing when the poll has no other transaction", () => {
    expect(pickDecision(["open", "settle"], "open", "settle")).toBeUndefined();
  });
});
