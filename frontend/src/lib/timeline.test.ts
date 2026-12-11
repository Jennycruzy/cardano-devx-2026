import { describe, expect, it } from "vitest";
import type { State } from "@off/data";
import { timelineOf } from "./timeline";

const s = (x: unknown) => x as State;
const status = (st: State) => Object.fromEntries(timelineOf(st).map((t) => [t.key, t.status]));

describe("timeline", () => {
  it("an open question has only been asked", () => {
    expect(status(s({ kind: "open" }))).toMatchObject({ asked: "now", answered: "todo", final: "todo" });
  });
  it("an answered question is waiting for a challenge or a payout", () => {
    expect(status(s({ kind: "answered", answer: "yes" }))).toMatchObject({ asked: "done", answered: "now", challenged: "todo" });
  });
  it("a challenged question is in court", () => {
    expect(status(s({ kind: "disputed", answer: "yes" }))).toMatchObject({ answered: "done", challenged: "now", court: "now" });
  });
  it("an unchallenged final answer skips the court", () => {
    const t = status(s({ kind: "final", answer: "yes", how: "unchallenged" }));
    expect(t).toMatchObject({ answered: "done", challenged: "skip", court: "skip", final: "done" });
  });
  it("a court result goes through every step, with one transaction each", () => {
    const steps = timelineOf(s({ kind: "final", answer: "no", how: "court" }));
    expect(steps.map((x) => x.status)).toEqual(["done", "done", "done", "done", "done"]);
    expect(steps.map((x) => x.txIndex)).toEqual([0, 1, 2, undefined, 3]);
  });
  it("a question taken back has no answer step", () => {
    const steps = timelineOf(s({ kind: "final", answer: "void", how: "cancelled" }));
    expect(steps.map((x) => x.key)).toEqual(["asked", "final"]);
    expect(steps[1]!.txIndex).toBe(1);
  });
});
