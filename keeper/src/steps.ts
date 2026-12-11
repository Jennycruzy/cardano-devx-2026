// Which permissionless step is ready, from a plain snapshot of the chain. The
// picker does no I/O and holds no state: run again on the same snapshot it
// names the same steps, and a step that has been taken is no longer in the
// next snapshot.

/** A margin past a bound before a step is tried, so the chain's clock has surely passed it. */
export const MARGIN_MS = 5_000;

export type PollView = {
  status: "Draft" | "Voting" | "Tally";
  draftEnd: number;
  votingEnd: number;
  tallyEnd: number;
  /** The option that has won, when one has. */
  winner: number | null;
  /** Votes cast and not yet counted. */
  pendingVotes: number;
};

export type QuestionView = {
  id: string;
  state:
    | { kind: "open" }
    | { kind: "answered"; at: number }
    | { kind: "disputed"; at: number; poll: PollView | undefined }
    | { kind: "final" };
  answerWindow: number;
  maxCourt: number;
};

export type BetView = { key: string; questionId: string; settleBy: number };

export type Snapshot = { now: number; questions: QuestionView[]; bets: BetView[] };

export type Step =
  | { kind: "finalise-unchallenged"; id: string }
  | { kind: "end-voting"; id: string }
  | { kind: "tally"; id: string }
  | { kind: "finalise-by-court"; id: string }
  | { kind: "expire"; id: string }
  | { kind: "settle"; key: string }
  | { kind: "timeout"; key: string };

/** When a disputed question whose poll is gone may expire (the same rule the library applies). */
export const overdueAt = (at: number, terms: { answerWindow: number; maxCourt: number }) =>
  at + terms.answerWindow + 2 * terms.maxCourt;

function questionStep(q: QuestionView, now: number): Step | undefined {
  const t = now - MARGIN_MS;
  switch (q.state.kind) {
    case "answered":
      return t >= q.state.at + q.answerWindow ? { kind: "finalise-unchallenged", id: q.id } : undefined;
    case "disputed": {
      const { poll, at } = q.state;
      if (poll === undefined) return t >= overdueAt(at, q) ? { kind: "expire", id: q.id } : undefined;
      if (poll.status === "Draft") return t >= poll.draftEnd ? { kind: "expire", id: q.id } : undefined;
      if (poll.status === "Voting") return t >= poll.votingEnd ? { kind: "end-voting", id: q.id } : undefined;
      if (poll.pendingVotes > 0 && now < poll.tallyEnd) return { kind: "tally", id: q.id };
      if (t < poll.tallyEnd) return undefined;
      return poll.winner !== null ? { kind: "finalise-by-court", id: q.id } : { kind: "expire", id: q.id };
    }
    default:
      return undefined;
  }
}

/** Every step that is ready, at most one per question and per bet. */
export function pickSteps(snapshot: Snapshot): Step[] {
  const { now } = snapshot;
  const steps: Step[] = [];
  const byId = new Map(snapshot.questions.map((q) => [q.id, q]));
  for (const q of snapshot.questions) {
    const step = questionStep(q, now);
    if (step) steps.push(step);
  }
  const seen = new Set<string>();
  for (const bet of snapshot.bets) {
    if (seen.has(bet.key)) continue;
    seen.add(bet.key);
    const q = byId.get(bet.questionId);
    if (q === undefined) continue;
    if (q.state.kind === "final") steps.push({ kind: "settle", key: bet.key });
    else if (now - MARGIN_MS >= bet.settleBy) steps.push({ kind: "timeout", key: bet.key });
  }
  return steps;
}

/**
 * How long until the next step becomes ready, so the keeper can wake for it
 * instead of waiting out a full tick: a court's result is settled the moment
 * its count ends, well before anyone could expire the question instead.
 * Undefined when no question is waiting on a clock.
 */
export function nextDueIn(snapshot: Snapshot): number | undefined {
  const { now } = snapshot;
  const due: number[] = [];
  for (const q of snapshot.questions) {
    const s = q.state;
    if (s.kind === "answered") due.push(s.at + q.answerWindow);
    if (s.kind === "disputed" && s.poll !== undefined) {
      const p = s.poll;
      due.push(p.status === "Draft" ? p.draftEnd : p.status === "Voting" ? p.votingEnd : p.tallyEnd);
    }
  }
  const waits = due.map((t) => t + MARGIN_MS - now).filter((ms) => ms > 0);
  return waits.length === 0 ? undefined : Math.min(...waits);
}
