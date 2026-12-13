import { describe, expect, it } from "vitest";

import { closeThenCount, countNow, forgivingDeps, votingPosition, type CourtDeps, type Signable } from "../src/court.ts";

// A simulated test network: blocks at given times, and a pool that checks a
// transaction against the slot after the latest block, as a node does.
const SLOT = 1_000;
type Tx = { txHash: string; from?: number; until?: number; parent?: string };

function sim(blocks: number[], start: number) {
  let now = start;
  const pool: Tx[] = [];
  const inBlock = new Map<string, number>();
  const tip = () => blocks.filter((b) => b <= now).at(-1) ?? 0;
  const valid = (tx: Tx, at: number) => (tx.from === undefined || tx.from <= at) && (tx.until === undefined || at < tx.until);
  const forge = (at: number) => {
    for (const tx of [...pool]) {
      if (!valid(tx, at) || (tx.parent !== undefined && !inBlock.has(tx.parent))) continue;
      inBlock.set(tx.txHash, at);
      pool.splice(pool.indexOf(tx), 1);
    }
  };
  const sends: Record<string, number> = {};
  const deps: CourtDeps = {
    slotMs: SLOT,
    tipTime: async () => tip(),
    seen: async (h) => inBlock.has(h),
    sleep: async (ms) => {
      for (const b of blocks) if (b > now && b <= now + ms) forge(b);
      now += ms;
    },
  };
  const tx = (t: Tx): Signable & { signed: boolean } => {
    const out = {
      txHash: t.txHash,
      signed: false,
      sign: async () => {
        out.signed = true;
      },
      submit: async () => {
        if (!out.signed) throw new Error("not signed");
        sends[t.txHash] = (sends[t.txHash] ?? 0) + 1;
        if (inBlock.has(t.txHash) || pool.some((x) => x.txHash === t.txHash)) return;
        if (!valid(t, tip() + SLOT)) throw new Error("OutsideValidityIntervalUTxO");
        if (t.parent !== undefined && !inBlock.has(t.parent) && !pool.some((x) => x.txHash === t.parent)) throw new Error("BadInputsUTxO");
        pool.push(t);
      },
    };
    return out;
  };
  return { deps, tx, inBlock, sends, get now() { return now; } };
}

const VOTING_END = 57_000;
const TALLY_END = 177_000;
// the block times of the court that went void, in seconds after 11:06:00 UTC
const LIVE = [16, 40, 65, 106, 107, 117, 127, 188, 201].map((s) => s * 1000);

describe("the keeper closing a court", () => {
  it("waits for the chain to reach the end of voting, then lands the closing and the count in one block", async () => {
    const c = sim(LIVE, VOTING_END - 30_000);
    let preparedAt = 0;
    const result = await closeThenCount(VOTING_END, TALLY_END, async () => {
      preparedAt = c.now;
      return { votes: 2, txs: [c.tx({ txHash: "close", from: VOTING_END }), c.tx({ txHash: "count", until: TALLY_END, parent: "close" })] };
    }, c.deps);
    // the votes are read only once a block past the end of voting is out: none can be cast after it
    expect(preparedAt).toBeGreaterThanOrEqual(65_000);
    expect(result.tipAtSend).toBe(65_000);
    expect(c.inBlock.get("close")).toBe(106_000);
    expect(c.inBlock.get("count")).toBe(106_000);
    expect(result.landed.map((l) => l.txHash)).toEqual(["close", "count"]);
  });

  it("counts several batches chained in one go", async () => {
    const c = sim([10_000, 30_000, 50_000], 0);
    const txs = [c.tx({ txHash: "close", from: 5_000 }), c.tx({ txHash: "count-1", parent: "close", until: 100_000 }), c.tx({ txHash: "count-2", parent: "count-1", until: 100_000 })];
    await closeThenCount(5_000, 100_000, async () => ({ votes: 9, txs }), c.deps);
    expect([...c.inBlock.entries()]).toEqual([["close", 30_000], ["count-1", 30_000], ["count-2", 30_000]]);
  });

  it("sends the same signed counting again until it is in a block, with long gaps between blocks", async () => {
    const c = sim([10_000, 95_000], 0);
    const count = c.tx({ txHash: "count", until: 100_000 });
    // the API refuses the first few hand-overs, until after the first block
    const submit = count.submit;
    let refusals = 4;
    count.submit = async () => {
      if (refusals-- > 0) throw new Error("503 Service Unavailable");
      return submit();
    };
    const landed = await countNow(100_000, [count], c.deps);
    expect(landed[0]!.txHash).toBe("count");
    expect(c.inBlock.get("count")).toBe(95_000);
  });

  it("reports the count it could not land before the window shut", async () => {
    const c = sim([10_000, 200_000], 0);
    await expect(countNow(100_000, [c.tx({ txHash: "count", from: 150_000, until: 100_000 })], c.deps)).rejects.toThrow(/not in a block/);
  });

  it("keeps going when a look at the chain fails", async () => {
    let calls = 0;
    const deps = forgivingDeps({
      tipTime: async () => {
        calls += 1;
        if (calls === 2) throw new Error("429 Too Many Requests");
        return 1_000 * calls;
      },
      seen: async () => {
        throw new Error("socket hang up");
      },
    }, SLOT);
    expect(await deps.tipTime()).toBe(1_000);
    expect(await deps.tipTime()).toBe(1_000);
    expect(await deps.tipTime()).toBe(3_000);
    expect(await deps.seen("x")).toBe(false);
  });
});

describe("the position a juror votes with", () => {
  const pos = (stake: bigint, ...locks: string[]) => ({ stake, datum: { locks: locks.map((proposalId) => ({ proposalId, unlockTime: 9e15 })) } });
  it("is the whole stake, even while it is locked by a vote in another court", () => {
    const whole = pos(9_000n, "court-a");
    expect(votingPosition([whole], "court-b", 100n)).toBe(whole);
  });
  it("never votes twice in the same court", () => {
    expect(votingPosition([pos(9_000n, "court-a")], "court-a", 100n)).toBeUndefined();
  });
  it("takes the largest position that can vote, and none under the vote threshold", () => {
    const small = pos(50n);
    const big = pos(3_000n);
    expect(votingPosition([small, big], "p", 100n)).toBe(big);
    expect(votingPosition([small], "p", 100n)).toBeUndefined();
  });
});
