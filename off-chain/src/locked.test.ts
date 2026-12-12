import { describe, expect, it } from "vitest";

import { requireBlueprint } from "./blueprint.js";
import { lockedForeverScript } from "./court-token.js";
import { addressOf } from "./scripts.js";

describe("the script with no spending path", () => {
  it("has the hash the compiler gives it, so its address is the one the ledger sees", () => {
    const entry = requireBlueprint().validators.find((v) => v.title === "locked_forever.locked_forever.spend") as unknown as { hash: string };
    expect(lockedForeverScript().hash).toBe(entry.hash);
  });
  it("sits at a script address on preprod", () => {
    expect(addressOf(lockedForeverScript(), 0)).toMatch(/^addr_test1w/);
  });
});
