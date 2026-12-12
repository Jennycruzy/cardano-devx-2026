import { describe, expect, it } from "vitest";

import { CLOSE_LEAD_MS, COURT_WATCH_MS, JUROR_WATCH_MS, MARGIN_MS, courtAlerts, nextDueIn, overdueAt, pickSteps, type BetView, type PollView, type QuestionView, type Step } from "../src/steps.ts";

const NOW = 2_000_000_000_000;
const WINDOW = 600_000;
const COURT = 900_000;

const question = (id: string, state: QuestionView["state"]): QuestionView => ({ id, state, answerWindow: WINDOW, maxCourt: COURT });
const poll = (over: Partial<PollView>): PollView => ({
  status: "Voting",
  draftEnd: NOW - 3_000_000,
  votingEnd: NOW - 2_000_000,
  tallyEnd: NOW - 1_000_000,
  winner: null,
  pendingVotes: 0,
  ...over,
});
const steps = (now: number, questions: QuestionView[], bets: BetView[] = []): Step[] => pickSteps({ now, questions, bets });

describe("an answered question", () => {
  const at = NOW - WINDOW - MARGIN_MS;

  it("is finalised once the window is over", () => {
    expect(steps(NOW, [question("a", { kind: "answered", at })])).toEqual([{ kind: "finalise-unchallenged", id: "a" }]);
  });

  it("is left alone while it can still be challenged", () => {
    expect(steps(at + WINDOW + MARGIN_MS - 1, [question("a", { kind: "answered", at })])).toEqual([]);
    expect(steps(at + WINDOW + MARGIN_MS, [question("a", { kind: "answered", at })])).toHaveLength(1);
  });
});

describe("a question with an open or settled state", () => {
  it("needs nothing", () => {
    expect(steps(NOW, [question("o", { kind: "open" }), question("f", { kind: "final" })])).toEqual([]);
  });
});

describe("a disputed question", () => {
  const disputed = (p: PollView | undefined, at = NOW) => question("d", { kind: "disputed", at, poll: p });

  it("takes up closing the vote shortly before the voting stage is over, to send it the moment it can land", () => {
    expect(steps(NOW, [disputed(poll({ status: "Voting", votingEnd: NOW - MARGIN_MS }))])).toEqual([{ kind: "end-voting", id: "d", by: NOW - 1_000_000 }]);
    expect(steps(NOW, [disputed(poll({ status: "Voting", votingEnd: NOW + CLOSE_LEAD_MS, tallyEnd: NOW + 200_000 }))])).toEqual([{ kind: "end-voting", id: "d", by: NOW + 200_000 }]);
    expect(steps(NOW, [disputed(poll({ status: "Voting", votingEnd: NOW + CLOSE_LEAD_MS + 1 }))])).toEqual([]);
  });

  it("wakes in time to take up closing the vote", () => {
    const p = poll({ status: "Voting", votingEnd: NOW + CLOSE_LEAD_MS + 10_000, tallyEnd: NOW + 300_000 });
    expect(nextDueIn({ now: NOW, questions: [disputed(p)], bets: [] })).toBe(10_000);
  });

  it("counts the votes cast while the tally stage lasts", () => {
    expect(steps(NOW, [disputed(poll({ status: "Tally", pendingVotes: 2, tallyEnd: NOW + 60_000 }))])).toEqual([{ kind: "tally", id: "d", by: NOW + 60_000 }]);
  });

  it("waits for the tally stage to end when every vote is counted", () => {
    expect(steps(NOW, [disputed(poll({ status: "Tally", pendingVotes: 0, tallyEnd: NOW + 60_000 }))])).toEqual([]);
  });

  it("settles by the court when the tally stage is over and there is a winner", () => {
    expect(steps(NOW, [disputed(poll({ status: "Tally", winner: 1 }))])).toEqual([{ kind: "finalise-by-court", id: "d" }]);
  });

  it("expires the question when the court reached no winner", () => {
    expect(steps(NOW, [disputed(poll({ status: "Tally", winner: null }))])).toEqual([{ kind: "expire", id: "d" }]);
  });

  it("expires it when the draft was never accepted and ran out", () => {
    expect(steps(NOW, [disputed(poll({ status: "Draft" }))])).toEqual([{ kind: "expire", id: "d" }]);
    expect(steps(NOW, [disputed(poll({ status: "Draft", draftEnd: NOW + 1_000 }))])).toEqual([]);
  });

  it("expires it when the poll is gone and the court's time and its grace are over", () => {
    const at = NOW - (WINDOW + 2 * COURT) - MARGIN_MS;
    expect(overdueAt(at, { answerWindow: WINDOW, maxCourt: COURT })).toBe(NOW - MARGIN_MS);
    expect(steps(NOW, [disputed(undefined, at)])).toEqual([{ kind: "expire", id: "d" }]);
    expect(steps(NOW - 1, [disputed(undefined, at)])).toEqual([]);
  });
});

describe("matched bets", () => {
  const bet = (over: Partial<BetView> = {}): BetView => ({ key: "tx#0", questionId: "q", settleBy: NOW + 1_000_000, ...over });

  it("settle once their question is settled", () => {
    expect(steps(NOW, [question("q", { kind: "final" })], [bet()])).toEqual([{ kind: "settle", key: "tx#0" }]);
  });

  it("wait while their question is open and it is not yet time to give up", () => {
    expect(steps(NOW, [question("q", { kind: "open" })], [bet()])).toEqual([]);
  });

  it("time out when their question never settled and the time is up", () => {
    const late = bet({ settleBy: NOW - MARGIN_MS });
    expect(steps(NOW, [question("q", { kind: "open" })], [late])).toEqual([{ kind: "timeout", key: "tx#0" }]);
    expect(steps(NOW, [question("q", { kind: "disputed", at: NOW, poll: undefined })], [late]).map((s) => s.kind)).toContain("timeout");
  });

  it("do nothing for a question the keeper can not see", () => {
    expect(steps(NOW, [], [bet()])).toEqual([]);
  });

  it("are named once however often they are listed", () => {
    expect(steps(NOW, [question("q", { kind: "final" })], [bet(), bet()])).toEqual([{ kind: "settle", key: "tx#0" }]);
  });
});

describe("the picker", () => {
  it("gives the same steps for the same snapshot", () => {
    const snapshot = { now: NOW, questions: [question("a", { kind: "answered", at: NOW - 2 * WINDOW }), question("q", { kind: "final" })], bets: [{ key: "t#1", questionId: "q", settleBy: 0 }] };
    expect(pickSteps(snapshot)).toEqual(pickSteps(snapshot));
    expect(pickSteps(snapshot)).toHaveLength(2);
  });
});

describe("when the next step is due", () => {
  const snap = (questions: QuestionView[], now = NOW) => ({ now, questions, bets: [] });
  const disputed = (p: PollView) => question("d", { kind: "disputed", at: NOW - 1_000_000, poll: p });

  it("is the moment the count ends, so the court's result is settled at once", () => {
    const p = poll({ status: "Tally", tallyEnd: NOW + 20_000 });
    expect(nextDueIn(snap([disputed(p)]))).toBe(20_000 + MARGIN_MS);
  });

  it("is the soonest of several clocks", () => {
    const a = question("a", { kind: "answered", at: NOW - WINDOW + 40_000 });
    const p = poll({ status: "Draft", draftEnd: NOW + 15_000 });
    expect(nextDueIn(snap([a, disputed(p)]))).toBe(15_000 + MARGIN_MS);
  });

  it("is nothing when no question waits on a clock", () => {
    expect(nextDueIn(snap([question("o", { kind: "open" })]))).toBeUndefined();
    expect(nextDueIn(snap([disputed(poll({ status: "Tally", tallyEnd: NOW - 60_000 }))]))).toBeUndefined();
  });
});

describe("the court's short windows", () => {
  const disputed = (p: PollView) => question("d", { kind: "disputed", at: NOW - 1_000_000, poll: p });
  const snap = (p: PollView, now = NOW) => ({ now, questions: [disputed(p)], bets: [] as BetView[] });

  it("opens a cosigned draft while it can still be opened, instead of waiting to reject it", () => {
    const draft = poll({ status: "Draft", draftEnd: NOW + 60_000, votingEnd: NOW + 120_000, tallyEnd: NOW + 180_000 });
    expect(steps(NOW, [disputed(draft)])).toEqual([{ kind: "accept-draft", id: "d", by: NOW + 60_000 }]);
  });

  it("rejects a draft nobody opened only after its time is over", () => {
    const draft = poll({ status: "Draft", draftEnd: NOW - MARGIN_MS, votingEnd: NOW + 60_000, tallyEnd: NOW + 120_000 });
    expect(steps(NOW, [disputed(draft)])).toEqual([{ kind: "expire", id: "d" }]);
  });

  it("looks again every few seconds while a vote is over and not closed, or closed and not counted", () => {
    expect(nextDueIn(snap(poll({ status: "Voting", votingEnd: NOW - 1_000, tallyEnd: NOW + 100_000 })))).toBe(COURT_WATCH_MS);
    expect(nextDueIn(snap(poll({ status: "Tally", pendingVotes: 1, tallyEnd: NOW + 100_000 })))).toBe(COURT_WATCH_MS);
  });

  it("looks often while a vote is open, so the juror votes soon after the court opens", () => {
    expect(nextDueIn(snap(poll({ status: "Voting", votingEnd: NOW + 600_000, tallyEnd: NOW + 700_000 })))).toBe(JUROR_WATCH_MS);
  });

  it("puts the court's steps before the rest", () => {
    const answered = question("a", { kind: "answered", at: NOW - 2 * WINDOW });
    const voting = disputed(poll({ status: "Voting", votingEnd: NOW - MARGIN_MS, tallyEnd: NOW + 60_000 }));
    expect(steps(NOW, [answered, voting]).map((s) => s.kind)).toEqual(["end-voting", "finalise-unchallenged"]);
  });

  it("raises an alert for a vote that was not closed, and for votes that were not counted", () => {
    const late = poll({ status: "Voting", votingEnd: NOW - 40_000, tallyEnd: NOW + 80_000 });
    expect(courtAlerts(snap(late))[0]).toMatch(/ALERT court d: voting ended 40 s ago and is not closed; 80 s left/);
    const uncounted = poll({ status: "Tally", pendingVotes: 2, votingEnd: NOW - 90_000, tallyEnd: NOW + 30_000 });
    expect(courtAlerts(snap(uncounted))[0]).toMatch(/2 vote\(s\) not counted; 30 s left/);
    expect(courtAlerts(snap(poll({ status: "Voting", votingEnd: NOW + 5_000 })))).toEqual([]);
  });
});
