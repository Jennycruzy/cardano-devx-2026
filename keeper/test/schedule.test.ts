import { describe, expect, it } from "vitest";

import { answerable, batchDue, batchTimes, cancelByFor, DEFAULT_PLAN, matchable, MINUTE, REPLAY_EVERY_MS, recycleAmount, replayDue } from "../src/schedule.ts";

const T = Date.UTC(2026, 11, 12, 10, 0, 0);

describe("the question batches", () => {
  it("is due when nothing has been asked", () => {
    expect(batchDue(T, undefined)).toBe(true);
  });

  it("waits two hours from the last batch, which is known by its latest event", () => {
    const madeAt = T;
    const latestEvent = madeAt + 270 * MINUTE;
    expect(batchDue(madeAt + 119 * MINUTE, latestEvent)).toBe(false);
    expect(batchDue(madeAt + 120 * MINUTE, latestEvent)).toBe(true);
  });

  it("is not due twice for the same batch", () => {
    const times = batchTimes(T);
    expect(batchDue(T + MINUTE, Math.max(...times))).toBe(false);
  });

  it("puts each question 30, 60 and 90 minutes ahead on a whole minute", () => {
    const times = batchTimes(T + 17_000);
    expect(times).toEqual([150, 210, 270].map((m) => Math.ceil((T + 17_000 + m * MINUTE) / MINUTE) * MINUTE));
    for (const t of times) expect(t % MINUTE).toBe(0);
    expect(DEFAULT_PLAN.leadsMin).toEqual([150, 210, 270]);
  });
});

describe("bets opening", () => {
  it("opens a quarter of an hour after the question is asked, so bets stay open for hours", () => {
    expect(cancelByFor(T, T + 240 * MINUTE)).toBe(T + 15 * MINUTE);
    expect(cancelByFor(T, T + 10 * MINUTE)).toBe(T + 10 * MINUTE);
  });

  it("never opens after the event", () => {
    expect(cancelByFor(T + 10 * MINUTE, T + 5 * MINUTE)).toBe(T + 5 * MINUTE);
  });
});

describe("the replay question", () => {
  it("is asked when there is none, then every six minutes", () => {
    const lead = 11 * MINUTE;
    expect(replayDue(T, undefined, lead)).toBe(true);
    const event = T + lead;
    expect(replayDue(T + 5 * MINUTE, event, lead)).toBe(false);
    expect(replayDue(T + 6 * MINUTE, event, lead)).toBe(true);
  });

  it("always leaves a wrong answer open to challenge", () => {
    // the answer lands up to two minutes after its event; the window is ten minutes
    const lead = 11 * MINUTE;
    const window = 10 * MINUTE;
    const events: number[] = [];
    for (let at = T; at < T + 3 * 60 * MINUTE; at += MINUTE) {
      if (replayDue(at, events.at(-1), lead)) events.push(at + lead);
    }
    for (let at = events[3]! + 2 * MINUTE; at < events.at(-4)!; at += MINUTE) {
      const open = events.filter((e) => at >= e + 2 * MINUTE && at < e + window);
      expect(open.length).toBeGreaterThan(0);
    }
    expect(REPLAY_EVERY_MS).toBe(6 * MINUTE);
  });
});

describe("matching the question bot's offers", () => {
  const q = { cancelBy: T, eventTime: T + 30 * MINUTE };
  it("waits for the bets to open", () => {
    expect(matchable(T + 10_000, q, T + 30 * MINUTE)).toBe(false);
    expect(matchable(T + 30_000, q, T + 30 * MINUTE)).toBe(true);
  });
  it("stops a minute before the event or the offer's last time", () => {
    expect(matchable(T + 29 * MINUTE, q, T + 30 * MINUTE)).toBe(true);
    expect(matchable(T + 29 * MINUTE + 1, q, T + 30 * MINUTE)).toBe(false);
    expect(matchable(T + 10 * MINUTE, q, T + 10 * MINUTE + 30_000)).toBe(false);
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
