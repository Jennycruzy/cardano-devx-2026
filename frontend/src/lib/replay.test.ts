import { describe, expect, it } from "vitest";
import type { AnswerDatum } from "@off/data";
import { minutesUntil, nextFakeAt, tooLateFor } from "./replay";

const T = 1_800_000_000_000;
const q = (text: string, kind: string, eventTime: number) => ({ datum: { question: { text, eventTime }, state: { kind } } as unknown as AnswerDatum });

describe("the next wrong answer", () => {
  it("comes a minute after the earliest demo question still waiting for its answer", () => {
    const qs = [
      q("Demo: faked result — later", "open", T + 600_000),
      q("Demo: faked result — sooner", "open", T + 240_000),
      q("Demo: faked result — answered", "answered", T + 10_000),
      q("Will ADA close above 1?", "open", T + 60_000),
    ];
    expect(nextFakeAt(qs, T)).toBe(T + 300_000);
    expect(minutesUntil(nextFakeAt(qs, T)!, T)).toBe(5);
  });
  it("is unknown when no demo question waits", () => {
    expect(nextFakeAt([q("Demo: faked result — x", "final", T)], T)).toBeUndefined();
  });
  it("counts an event already past as due now", () => {
    expect(nextFakeAt([q("Demo: faked result — x", "open", T - 5_000)], T)).toBe(T + 60_000);
    expect(minutesUntil(T + 10_000, T)).toBe(1);
  });
});

describe("too late for this one", () => {
  it("after the last moment to challenge, for anyone", () => {
    expect(tooLateFor(T, T, true)).toBe(true);
    expect(tooLateFor(T, T - 1_000, true)).toBe(false);
  });
  it("with under four minutes left, for someone who still has to set up", () => {
    expect(tooLateFor(T, T - 200_000, false)).toBe(true);
    expect(tooLateFor(T, T - 300_000, false)).toBe(false);
  });
});
