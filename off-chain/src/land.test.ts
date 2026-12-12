import { describe, expect, it } from "vitest";

import { landInOrder, waitForSlot, type Landable } from "./land.js";

// A chain with blocks at fixed times and a pool that checks a transaction
// against the slot after its latest block, as a node does.
const SLOT = 1_000;
type Tx = { txHash: string; from?: number; until?: number; parent?: string };

function chain(blocks: number[], start = 0) {
  let now = start;
  const pool: Tx[] = [];
  const inBlock = new Map<string, number>();
  const tip = () => blocks.filter((b) => b <= now).at(-1) ?? 0;
  const valid = (tx: Tx, at: number) => (tx.from === undefined || tx.from <= at) && (tx.until === undefined || at < tx.until);
  const forge = (at: number) => {
    for (const tx of [...pool]) {
      if (!valid(tx, at)) continue;
      if (tx.parent !== undefined && !inBlock.has(tx.parent)) continue;
      inBlock.set(tx.txHash, at);
      pool.splice(pool.indexOf(tx), 1);
    }
    // what can no longer be valid leaves the pool
    for (const tx of [...pool]) if (tx.until !== undefined && at >= tx.until) pool.splice(pool.indexOf(tx), 1);
  };
  const submitted: string[] = [];
  return {
    inBlock,
    submitted,
    pool,
    get now() { return now; },
    deps: {
      tipTime: async () => tip(),
      seen: async (h: string) => inBlock.has(h),
      sleep: async (ms: number) => {
        for (const b of blocks) if (b > now && b <= now + ms) forge(b);
        now += ms;
      },
    },
    tx(t: Tx): Landable {
      return {
        txHash: t.txHash,
        submit: async () => {
          submitted.push(t.txHash);
          if (inBlock.has(t.txHash) || pool.some((x) => x.txHash === t.txHash)) return;
          if (!valid(t, tip() + SLOT)) throw new Error("OutsideValidityIntervalUTxO");
          if (t.parent !== undefined && !inBlock.has(t.parent) && !pool.some((x) => x.txHash === t.parent)) throw new Error("BadInputsUTxO");
          pool.push(t);
        },
      };
    },
  };
}

// the court that went void: block times in seconds after 11:06:00 UTC on the day, voting ended at 57 s, counting at 177 s
const LIVE_BLOCKS = [16, 40, 65, 106, 107, 117, 127, 188, 201, 202, 232, 246, 250, 266, 300].map((s) => s * 1000);
const VOTING_END = 57_000;
const TALLY_END = 177_000;

describe("closing a vote and counting it in one go", () => {
  it("lands both in the first block that takes the closing, on the blocks of the court that went void", async () => {
    const c = chain(LIVE_BLOCKS, VOTING_END - 20_000);
    const tip = await waitForSlot(VOTING_END, SLOT, TALLY_END, c.deps);
    expect(tip).toBe(65_000);
    const close = c.tx({ txHash: "close", from: VOTING_END });
    const count = c.tx({ txHash: "count", until: TALLY_END, parent: "close" });
    const landed = await landInOrder([close, count], TALLY_END, c.deps);
    expect(c.inBlock.get("close")).toBe(106_000);
    expect(c.inBlock.get("count")).toBe(106_000);
    expect(landed.map((l) => l.txHash)).toEqual(["close", "count"]);
  });

  it("would have missed the count the old way: counting sent after the closing was seen, into the 61 s gap", async () => {
    const c = chain(LIVE_BLOCKS, 127_500);
    const count = c.tx({ txHash: "late-count", until: TALLY_END });
    await expect(landInOrder([count], TALLY_END, c.deps)).rejects.toThrow(/not in a block before/);
    // sent just after the 127 s block, the next block came at 188 s, past the end of counting
    expect(c.inBlock.has("late-count")).toBe(false);
  });

  it("keeps handing over the same bytes when a pool drops them", async () => {
    const c = chain([10_000, 30_000, 50_000], 0);
    const close = c.tx({ txHash: "close" });
    const count = c.tx({ txHash: "count", until: 60_000, parent: "close" });
    // the pool loses everything once, between two blocks
    const sleep = c.deps.sleep;
    let dropped = false;
    const deps = {
      ...c.deps,
      sleep: async (ms: number) => {
        if (!dropped && c.now >= 6_000) {
          dropped = true;
          c.pool.splice(0);
        }
        await sleep(ms);
      },
    };
    await landInOrder([close, count], 60_000, deps);
    expect(c.inBlock.get("close")).toBe(10_000);
    expect(c.inBlock.get("count")).toBe(10_000);
    expect(new Set(c.submitted)).toEqual(new Set(["close", "count"]));
  });

  it("names what did not land once the chain passes the deadline", async () => {
    const c = chain([10_000, 100_000], 0);
    const count = c.tx({ txHash: "count", from: 50_000, until: 60_000 });
    await expect(landInOrder([count], 60_000, c.deps)).rejects.toThrow(/count/);
  });

  it("does not wait for the slot when the chain is already past it", async () => {
    const c = chain([10_000, 20_000], 25_000);
    expect(await waitForSlot(15_000, SLOT, 60_000, c.deps)).toBe(20_000);
  });

  it("gives up waiting for the slot when the chain passes the deadline first", async () => {
    const c = chain([10_000, 70_000], 0);
    await expect(waitForSlot(65_000, SLOT, 60_000, c.deps)).rejects.toThrow(/passed/);
  });
});
