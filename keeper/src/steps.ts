// Which permissionless step is ready, from a plain snapshot of the chain. The
// picker does no I/O and holds no state: run again on the same snapshot it
// names the same steps, and a step that has been taken is no longer in the
// next snapshot.

/** A margin past a bound before a step is tried, so the chain's clock has surely passed it. */
export const MARGIN_MS = 5_000;

/** How often the keeper looks again while a court step is due. */
export const COURT_WATCH_MS = 3_000;

/**
 * How long before the end of voting the keeper takes up a court's closing
 * step. It then watches the chain's latest block and sends the closing and the
 * counting together the moment a node can take them.
 */
export const CLOSE_LEAD_MS = 30_000;

/** How often the keeper looks while a vote is open. */
export const JUROR_WATCH_MS = 15_000;

/** A poll is late when its vote is over but nobody has closed it, or it is closed and its votes are not counted. */
export const ALERT_AFTER_MS = 20_000;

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
  | { kind: "accept-draft"; id: string; by: number }
  | { kind: "end-voting"; id: string; by: number }
  | { kind: "tally"; id: string; by: number }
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
      // a challenge cosigned by the challenger's own stake is valid to open: open it while it still can be, so a closed tab never voids a correct challenge
      if (poll.status === "Draft") {
        if (now < poll.draftEnd - MARGIN_MS) return { kind: "accept-draft", id: q.id, by: poll.draftEnd };
        return t >= poll.draftEnd ? { kind: "expire", id: q.id } : undefined;
      }
      if (poll.status === "Voting") return now >= poll.votingEnd - CLOSE_LEAD_MS ? { kind: "end-voting", id: q.id, by: poll.tallyEnd } : undefined;
      if (poll.pendingVotes > 0 && now < poll.tallyEnd) return { kind: "tally", id: q.id, by: poll.tallyEnd };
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
  // the court's steps have short windows, so they go first
  const court = (x: Step) => (x.kind === "accept-draft" || x.kind === "end-voting" || x.kind === "tally" ? 0 : 1);
  return steps.sort((a, b) => court(a) - court(b));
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
      // the count window is short: while a vote is waiting to be closed or counted, check every few seconds
      // a vote is open: look often, so the juror votes soon after the court opens
      if (p.status === "Voting" && now < p.votingEnd) due.push(now + JUROR_WATCH_MS - MARGIN_MS, p.votingEnd - CLOSE_LEAD_MS - MARGIN_MS);
      if ((p.status === "Voting" && now >= p.votingEnd) || (p.status === "Tally" && p.pendingVotes > 0 && now < p.tallyEnd)) return COURT_WATCH_MS;
      due.push(p.status === "Draft" ? p.draftEnd : p.status === "Voting" ? p.votingEnd : p.tallyEnd);
    }
  }
  const waits = due.map((t) => t + MARGIN_MS - now).filter((ms) => ms > 0);
  return waits.length === 0 ? undefined : Math.min(...waits);
}

/**
 * Lines to log loudly: a court whose vote is over for more than `ALERT_AFTER_MS`
 * and has not been closed, or whose count phase is running with votes that are
 * not counted. Each names how long is left before the count window closes.
 */
export function courtAlerts(snapshot: Snapshot): string[] {
  const { now } = snapshot;
  const lines: string[] = [];
  for (const q of snapshot.questions) {
    if (q.state.kind !== "disputed" || q.state.poll === undefined) continue;
    const p = q.state.poll;
    if (p.status === "Voting" && now - p.votingEnd > ALERT_AFTER_MS) {
      lines.push(`ALERT court ${q.id}: voting ended ${Math.round((now - p.votingEnd) / 1000)} s ago and is not closed; ${Math.max(0, Math.round((p.tallyEnd - now) / 1000))} s left to count`);
    }
    if (p.status === "Tally" && p.pendingVotes > 0 && now < p.tallyEnd && now - p.votingEnd > 60_000) {
      lines.push(`ALERT court ${q.id}: ${p.pendingVotes} vote(s) not counted; ${Math.max(0, Math.round((p.tallyEnd - now) / 1000))} s left to count`);
    }
  }
  return lines;
}
