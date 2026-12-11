import { describe, expect, it } from "vitest";

import { answerable, batchDue, batchTimes, cancelByFor, DEFAULT_PLAN, MINUTE, recycleAmount, replayDue } from "../src/schedule.ts";

const T = Date.UTC(2026, 11, 12, 10, 0, 0);

describe("the question batches", () => {
  it("is due when nothing has been asked", () => {
    expect(batchDue(T, undefined)).toBe(true);
  });

  it("waits two hours from the last batch, which is known by its latest event", () => {
    const madeAt = T;
    const latestEvent = madeAt + 90 * MINUTE;
    expect(batchDue(madeAt + 119 * MINUTE, latestEvent)).toBe(false);
    expect(batchDue(madeAt + 120 * MINUTE, latestEvent)).toBe(true);
  });

  it("is not due twice for the same batch", () => {
    const times = batchTimes(T);
    expect(batchDue(T + MINUTE, Math.max(...times))).toBe(false);
  });

  it("puts each question 30, 60 and 90 minutes ahead on a whole minute", () => {
    const times = batchTimes(T + 17_000);
    expect(times).toEqual([30, 60, 90].map((m) => Math.ceil((T + 17_000 + m * MINUTE) / MINUTE) * MINUTE));
    for (const t of times) expect(t % MINUTE).toBe(0);
    expect(DEFAULT_PLAN.leadsMin).toEqual([30, 60, 90]);
  });
});

describe("bets opening", () => {
  it("opens an hour before the event, but never in the past", () => {
    expect(cancelByFor(T, T + 90 * MINUTE)).toBe(T + 30 * MINUTE);
    expect(cancelByFor(T, T + 30 * MINUTE)).toBe(T);
  });

  it("never opens after the event", () => {
    expect(cancelByFor(T + 10 * MINUTE, T + 5 * MINUTE)).toBe(T + 5 * MINUTE);
  });
});

describe("the replay question", () => {
  it("is asked when there is none, then about every hour", () => {
    const lead = 11 * MINUTE;
    expect(replayDue(T, undefined, lead)).toBe(true);
    const event = T + lead;
    expect(replayDue(T + 59 * MINUTE, event, lead)).toBe(false);
    expect(replayDue(T + 60 * MINUTE, event, lead)).toBe(true);
  });
});

describe("answering", () => {
  it("opens at the event time and closes at the last moment to answer", () => {
    expect(answerable(T - 1, T, T + 20 * MINUTE)).toBe(false);
    expect(answerable(T, T, T + 20 * MINUTE)).toBe(true);
    expect(answerable(T + 20 * MINUTE, T, T + 20 * MINUTE)).toBe(false);
  });
});

describe("sending earnings back", () => {
  const ada = (n: number) => BigInt(n) * 1_000_000n;

  it("sends what is above what the wallet keeps", () => {
    expect(recycleAmount(ada(1_500), ada(1_000), ada(100))).toBe(ada(500));
  });

  it("sends nothing for a small surplus", () => {
    expect(recycleAmount(ada(1_050), ada(1_000), ada(100))).toBe(0n);
    expect(recycleAmount(ada(500), ada(1_000), ada(100))).toBe(0n);
  });
});
