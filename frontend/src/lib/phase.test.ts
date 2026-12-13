import { describe, expect, it } from "vitest";
import type { AnswerDatum } from "@off/data";
import type { Poll } from "@off/dao";
import { actionsFor, type ActionContext, CHALLENGE_LEAD_MS, challengeBy, deadlineOf, nextStepLabel, PHASE_LABEL, phaseOf, TOO_LATE_TO_CHALLENGE } from "./phase";

const T0 = 1_800_000_000_000;
const terms = { answerWindow: 600_000, bond: 5_000_000n, maxCourt: 700_000 };
const question = { eventTime: T0, cancelBy: T0 - 1000, answerBy: T0 + 3_600_000, reward: 10n, requester: "r" };
const datum = (state: unknown) => ({ question, terms, state }) as unknown as AnswerDatum;
const pollWith = (status: unknown): Poll =>
  ({
    id: "p",
    datum: { thresholds: { execute: 100n }, startTime: T0, timingConfig: { draftLength: 300_000, votingLength: 180_000, tallyLength: 120_000 }, status },
  }) as unknown as Poll;

describe("phaseOf", () => {
  it("follows an unanswered question", () => {
    const d = datum({ kind: "open" });
    expect(phaseOf(d, undefined, T0 - 1, 0)).toBe("waiting");
    expect(phaseOf(d, undefined, T0, 0)).toBe("answerable");
    expect(phaseOf(d, undefined, question.answerBy + 1, 0)).toBe("lapsed");
  });
  it("opens the challenge window at the answer", () => {
    const d = datum({ kind: "answered", at: T0 });
    expect(phaseOf(d, undefined, T0 + 599_999, 0)).toBe("challengeable");
    expect(phaseOf(d, undefined, T0 + 600_000, 0)).toBe("closable");
  });
  it("walks the court", () => {
    const d = datum({ kind: "disputed", proposalId: "p" });
    expect(phaseOf(d, pollWith({ kind: "Draft" }), T0 + 1000, 0)).toBe("court-draft");
    expect(phaseOf(d, pollWith({ kind: "Voting" }), T0 + 400_000, 0)).toBe("court-voting");
    expect(phaseOf(d, pollWith({ kind: "Voting" }), T0 + 500_000, 0)).toBe("court-endable");
    expect(phaseOf(d, pollWith({ kind: "Tally", votes: [] }), T0 + 520_000, 0)).toBe("court-tally");
    expect(phaseOf(d, pollWith({ kind: "Tally", votes: [] }), T0 + 700_000, 0)).toBe("court-closable");
    expect(phaseOf(d, undefined, T0, 0)).toBe("court-closable");
  });
  it("is final", () => {
    expect(phaseOf(datum({ kind: "final" }), undefined, T0, 0)).toBe("final");
  });
});

const ctx = (over: Partial<ActionContext>): ActionContext => ({
  phase: "answerable", signer: true, isRequester: false, isAnswerer: false, takeable: 0, positions: 2, voted: false,
  now: T0, cancelBy: T0 - 1000, answerBy: T0 + 3_600_000, ...over,
});
const ids = (c: ActionContext) => actionsFor(c).map((a) => a.id);

describe("actionsFor", () => {
  it("offers an answer, and no bets, once the event time has come", () => {
    expect(ids(ctx({}))).toEqual(["answer"]);
  });
  it("offers bets before the event time", () => {
    expect(ids(ctx({ phase: "waiting", now: T0 - 5000 }))).toEqual(["bet-yes", "bet-no", "take"]);
  });
  it("disables take when there is nothing to take, with a reason", () => {
    const take = actionsFor(ctx({ phase: "waiting", now: T0 - 500 })).find((a) => a.id === "take")!;
    expect(take.enabled).toBe(false);
    expect(take.why).toMatch(/No open offers/);
    expect(actionsFor(ctx({ phase: "waiting", now: T0 - 500, takeable: 2 })).find((a) => a.id === "take")!.enabled).toBe(true);
  });
  it("disables everything that signs without a wallet", () => {
    for (const a of actionsFor(ctx({ signer: false }))) expect(a.enabled).toBe(false);
  });
  it("lets anyone but the answerer challenge", () => {
    const c = actionsFor(ctx({ phase: "challengeable", isAnswerer: true })).find((a) => a.id === "challenge")!;
    expect(c.enabled).toBe(false);
    expect(actionsFor(ctx({ phase: "challengeable" })).find((a) => a.id === "challenge")!.enabled).toBe(true);
  });
  it("offers a vote only while voting, once", () => {
    expect(ids(ctx({ phase: "court-voting" }))).toContain("vote");
    expect(actionsFor(ctx({ phase: "court-voting", voted: true })).find((a) => a.id === "vote")!.enabled).toBe(false);
    expect(ids(ctx({ phase: "challengeable" }))).not.toContain("vote");
  });
  it("offers the next step when one is due", () => {
    expect(ids(ctx({ phase: "closable" }))).toEqual(["next"]);
    expect(ids(ctx({ phase: "court-endable" }))).toEqual(["next"]);
    expect(ids(ctx({ phase: "final" }))).toEqual([]);
  });
  it("holds bets until the question can no longer be taken back", () => {
    const c = ctx({ phase: "waiting", takeable: 1, now: T0 - 5000, cancelBy: T0 - 1000 });
    expect(actionsFor(c).find((a) => a.id === "take")!.enabled).toBe(false);
    expect(actionsFor(c).find((a) => a.id === "take")!.why).toMatch(/Bets open/);
  });
  it("lets the requester take back only before bets open or after the answer time", () => {
    const early = ctx({ phase: "waiting", isRequester: true, now: T0 - 5000, cancelBy: T0 - 1000 });
    expect(actionsFor(early).find((a) => a.id === "cancel-ask")!.enabled).toBe(true);
    const mid = ctx({ phase: "answerable", isRequester: true });
    expect(actionsFor(mid).find((a) => a.id === "cancel-ask")!.enabled).toBe(false);
  });
  it("lets the requester take back a question nobody answered", () => {
    expect(ids(ctx({ phase: "lapsed", isRequester: true, now: T0 + 4_000_000 }))).toEqual(["cancel-ask"]);
    expect(ids(ctx({ phase: "waiting", isRequester: false }))).not.toContain("cancel-ask");
  });
});

describe("deadlineOf", () => {
  it("counts down to the end of the window it is in", () => {
    const answered = datum({ kind: "answered", at: T0 });
    expect(deadlineOf(answered, undefined, "challengeable")).toMatchObject({ at: T0 + 600_000 - CHALLENGE_LEAD_MS, total: 600_000 - CHALLENGE_LEAD_MS, label: "left to challenge" });
    const d = datum({ kind: "disputed", proposalId: "p" });
    expect(deadlineOf(d, pollWith({ kind: "Voting" }), "court-voting")).toMatchObject({ at: T0 + 480_000, total: 180_000 });
  });
  it("has no clock once settled or when a step is due", () => {
    expect(deadlineOf(datum({ kind: "final" }), undefined, "final")).toBeNull();
    expect(deadlineOf(datum({ kind: "answered", at: T0 }), undefined, "closable")).toBeNull();
  });
});

describe("the end of the challenge window", () => {
  const answered = datum({ kind: "answered", at: T0 });
  const end = T0 + 600_000;
  const at = (now: number, wallNow?: number) =>
    actionsFor(ctx({ phase: "challengeable", now, wallNow, challengeBy: challengeBy(answered) })).find((a) => a.id === "challenge")!;
  it("stops challenges 90 seconds before the window shuts, so the last one can still reach a block", () => {
    expect(CHALLENGE_LEAD_MS).toBe(90_000);
    expect(challengeBy(answered)).toBe(end - 90_000);
    expect(at(end - 179_000).enabled).toBe(true);
    expect(at(end - 90_001).enabled).toBe(true);
    expect(at(end - 90_000).enabled).toBe(false);
    expect(at(end - 90_000).why).toBe(TOO_LATE_TO_CHALLENGE);
    expect(at(end - 1).enabled).toBe(false);
  });
  it("reads the later of the chain's clock and the browser's", () => {
    expect(at(end - 150_000, end - 60_000).enabled).toBe(false);
    expect(at(end - 150_000, end - 120_000).enabled).toBe(true);
  });
  it("counts down to the last moment to challenge, then to the window's end", () => {
    expect(deadlineOf(answered, undefined, "challengeable", end - 100_000)).toMatchObject({ at: end - 90_000, label: "left to challenge" });
    expect(deadlineOf(answered, undefined, "challengeable", end - 30_000)).toMatchObject({ at: end, total: 90_000, label: "too late to challenge; the window shuts" });
  });
  it("has no cutoff for a question that is not answered", () => {
    expect(challengeBy(datum({ kind: "open" }))).toBeUndefined();
  });
});

describe("margin", () => {
  it("can hold a step back past its time", () => {
    const d = datum({ kind: "answered", at: T0 });
    expect(phaseOf(d, undefined, T0 + 600_000, 0)).toBe("closable");
    expect(phaseOf(d, undefined, T0 + 600_000, 15_000)).toBe("challengeable");
    expect(phaseOf(d, undefined, T0 + 615_000, 15_000)).toBe("closable");
  });
});

describe("court step labels", () => {
  it("chains the close and the count when votes are waiting", () => {
    expect(nextStepLabel("court-endable", pollWith({ kind: "Voting" }), 2)).toBe("Close the vote and count it");
    expect(nextStepLabel("court-endable", pollWith({ kind: "Voting" }), 0)).toBe("Close the vote");
    expect(PHASE_LABEL["court-endable"]).toBe("Votes are in; counting next");
  });
  it("shouts for the count while the count window is open", () => {
    expect(nextStepLabel("court-tally", pollWith({ kind: "Tally", votes: [0n, 0n, 0n] }), 1)).toBe("Count the votes now");
  });
  it("never offers to settle when the count has no winner", () => {
    expect(nextStepLabel("court-closable", pollWith({ kind: "Tally", votes: [0n, 0n, 0n] }), 3)).toBe("Close the court");
    expect(nextStepLabel("court-closable", pollWith({ kind: "Tally", votes: [0n, 5000n, 0n] }), 0)).toBe("Settle by the court's result");
  });
});
