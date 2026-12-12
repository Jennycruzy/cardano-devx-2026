import { describe, expect, it } from "vitest";

import { backoffMs, errorText, isTransient, retryUntil, runForever } from "../src/loop.ts";

describe("what counts as a struggling service", () => {
  it.each(["Koios answered 429", "HTTP 503 Service Unavailable", "connect ECONNRESET", "fetch failed", "request timed out", "Too Many Requests"])(
    "waits on: %s",
    (message) => expect(isTransient(new Error(message))).toBe(true),
  );

  it.each(["script evaluation failed: Spend[0] failed", "the question is not answered", "no input of 4296 lovelace"])(
    "does not wait on: %s",
    (message) => expect(isTransient(new Error(message))).toBe(false),
  );
});

describe("the wait between rounds", () => {
  it("is the normal wait while all goes well", () => {
    expect(backoffMs(0, 60_000)).toBe(60_000);
  });

  it("doubles with each failed round and stops at ten minutes", () => {
    expect(backoffMs(1, 60_000)).toBe(120_000);
    expect(backoffMs(2, 60_000)).toBe(240_000);
    expect(backoffMs(3, 60_000)).toBe(480_000);
    expect(backoffMs(4, 60_000)).toBe(600_000);
    expect(backoffMs(20, 60_000)).toBe(600_000);
  });
});

describe("running rounds", () => {
  it("backs off after a struggling round and returns to the normal wait after a good one", async () => {
    const waits: number[] = [];
    const outcomes = [{ transient: true }, { transient: true }, { transient: false }, { transient: false }];
    let i = 0;
    await runForever(async () => outcomes[i++]!, 1_000, {
      sleep: async (ms) => void waits.push(ms),
      stop: () => i >= outcomes.length,
    });
    expect(waits).toEqual([2_000, 4_000, 1_000, 1_000]);
  });

  it("wakes early for a step that is due before the next tick, but not in a tight loop", async () => {
    const waits: number[] = [];
    const outcomes = [{ transient: false, wakeInMs: 12_000 }, { transient: false, wakeInMs: 100 }, { transient: false, wakeInMs: 90_000 }];
    let i = 0;
    await runForever(async () => outcomes[i++]!, 60_000, { sleep: async (ms) => void waits.push(ms), stop: () => i >= outcomes.length });
    expect(waits).toEqual([12_000, 3_000, 60_000]);
  });

  it("treats a round that throws as a failure and goes on", async () => {
    const waits: number[] = [];
    const lines: string[] = [];
    let i = 0;
    await runForever(
      async () => {
        i++;
        if (i === 1) throw new Error("Koios answered 503");
        if (i === 2) throw new Error("the bet is gone");
        return { transient: false };
      },
      1_000,
      { sleep: async (ms) => void waits.push(ms), stop: () => i >= 3, log: (l) => lines.push(l) },
    );
    expect(waits).toEqual([2_000, 1_000, 1_000]);
    expect(lines.some((l) => l.includes("round failed: Koios answered 503"))).toBe(true);
  });
});

describe("a step with a short window", () => {
  const clock = (start: number) => {
    let t = start;
    return { now: async () => t, sleep: async (ms: number) => { t += ms; } };
  };

  it("is tried again until it works", async () => {
    const c = clock(0);
    let calls = 0;
    const result = await retryUntil(async () => { if (++calls < 3) throw new Error("not yet"); return "done"; }, 60_000, { ...c });
    expect(result).toBe("done");
    expect(calls).toBe(3);
  });

  it("is given up when the window closes, with the last error", async () => {
    const c = clock(0);
    let calls = 0;
    await expect(retryUntil(async () => { calls++; throw new Error("refused"); }, 10_000, { ...c })).rejects.toThrow("refused");
    expect(calls).toBeGreaterThan(1);
    expect(calls).toBeLessThan(5);
  });

  it("is not repeated when it can never work", async () => {
    const c = clock(0);
    let calls = 0;
    await expect(retryUntil(async () => { calls++; throw new Error("gone"); }, 60_000, { ...c, fatal: () => true })).rejects.toThrow("gone");
    expect(calls).toBe(1);
  });
});

describe("errorText", () => {
  it("names the cause under a wrapper, so a refusal shows the ledger's own reason", () => {
    const ledger = new Error("ConwayUtxowFailure (UtxoFailure (OutsideValidityIntervalUTxO ...))\nmore");
    const wrapped = new Error("the ledger refused the transaction\nsecond line", { cause: ledger });
    expect(errorText(wrapped)).toBe("the ledger refused the transaction <- ConwayUtxowFailure (UtxoFailure (OutsideValidityIntervalUTxO ...))");
  });
  it("reads a cause that is a plain value", () => {
    expect(errorText(new Error("refused", { cause: { status: 400, body: "BadInputsUTxO" } }))).toBe('refused <- {"status":400,"body":"BadInputsUTxO"}');
  });
  it("stops on a cycle and cuts a long line", () => {
    const a = new Error("a") as Error & { cause?: unknown };
    a.cause = a;
    expect(errorText(a)).toBe("a");
    expect(errorText(new Error("x".repeat(50)), 10)).toBe("xxxxxxxxxx...");
  });
});
