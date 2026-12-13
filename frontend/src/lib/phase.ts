import type { AnswerDatum } from "@off/data";
import type { Poll } from "@off/dao";
import { phases, winnerOf } from "@off/dao";
import { PUBLIC_TIMING } from "@off/context";

// Where a question is in its life, and which buttons that allows. Pure: the
// page passes in the clock and what it read from chain.

export type Phase =
  | "waiting" //        open, before the event time
  | "answerable" //     open, the event time has come
  | "lapsed" //         open, nobody answered in time
  | "challengeable" //  answered, the challenge window is open
  | "closable" //       answered, the window has ended with no challenge
  | "court-draft" //    challenged, the court is reading it
  | "court-voting" //   challenged, votes are open
  | "court-endable" //  voting time is over; the vote can be closed
  | "court-tally" //    votes are being counted
  | "court-closable" // the count is final (a winner or none)
  | "final";

/**
 * Margin added to the time a step opens. Pages pass the chain's own latest block time, not the
 * local clock: the node checks a transaction against its latest block, which can lag the wall
 * clock by a minute, so a step is ready only once the chain has reached it.
 */
export const SKEW_MS = 0;

/**
 * Challenges stop this long before the challenge window shuts: a challenge
 * must reach a block before the window's end. Preprod makes a block about
 * every 20 seconds, with gaps of two minutes now and then.
 */
export const CHALLENGE_LEAD_MS = PUBLIC_TIMING.disputeLeadMs;

/** The last moment to press Challenge on an answered question, or undefined if it is not answered. */
export function challengeBy(datum: AnswerDatum): number | undefined {
  const { state, terms } = datum;
  return state.kind === "answered" ? state.at + terms.answerWindow - CHALLENGE_LEAD_MS : undefined;
}

/** What the page says once it is too late to challenge. */
export const TOO_LATE_TO_CHALLENGE =
  "Too late to challenge this one: a challenge has to reach a block before the window shuts, so challenges stop 90 seconds before the end.";

export function phaseOf(datum: AnswerDatum, poll: Poll | undefined, wallNow: number, skew = SKEW_MS): Phase {
  const now = wallNow - skew;
  const { state, question, terms } = datum;
  switch (state.kind) {
    case "open":
      if (now < question.eventTime) return "waiting";
      if (now <= question.answerBy) return "answerable";
      return "lapsed";
    case "answered":
      return now < state.at + terms.answerWindow ? "challengeable" : "closable";
    case "final":
      return "final";
    case "disputed": {
      if (poll === undefined) return "court-closable";
      const { draftEnd, votingEnd, tallyEnd } = phases(poll.datum);
      const s = poll.datum.status.kind;
      if (s === "Draft") return now < draftEnd ? "court-draft" : "court-closable";
      if (s === "Voting") return now < votingEnd ? "court-voting" : "court-endable";
      return now < tallyEnd ? "court-tally" : "court-closable";
    }
  }
}

export type ActionId =
  | "bet-yes"
  | "bet-no"
  | "take"
  | "answer"
  | "challenge"
  | "vote"
  | "next"
  | "cancel-ask";

export type ActionView = { id: ActionId; label: string; enabled: boolean; why?: string };

export type ActionContext = {
  phase: Phase;
  /** a wallet is ready to sign */
  signer: boolean;
  /** the wallet is the question's requester */
  isRequester: boolean;
  /** the wallet is the answerer, who may not challenge their own answer */
  isAnswerer: boolean;
  /** open offers the wallet could take */
  takeable: number;
  /** the wallet holds court stake positions: one to challenge, one to vote */
  positions: number;
  voted: boolean;
  /** votes cast on the poll that nobody has counted yet */
  uncounted?: number;
  now: number;
  /** bets can be taken from here: the question can no longer be taken back */
  cancelBy: number;
  /** the last moment a challenge can still reach a block in time */
  challengeBy?: number;
  /** the browser's clock: a challenge's validity starts from it, and the chain's last block can lag it */
  wallNow?: number;
  answerBy: number;
};

/** The label of the "run next step" button for a phase, or null when there is nothing to run. */
export function nextStepLabel(phase: Phase, poll: Poll | undefined, uncounted = 0): string | null {
  switch (phase) {
    case "closable":
      return "Pay out the unchallenged answer";
    case "court-draft":
      return "Open the vote";
    case "court-endable":
      return uncounted > 0 ? "Close the vote and count it" : "Close the vote";
    case "court-tally":
      return "Count the votes now";
    case "court-closable":
      // "settle" only when the count has produced a winner; votes left uncounted at this point never count
      return poll !== undefined && winnerOf(poll.datum) !== null ? "Settle by the court's result" : "Close the court";
    default:
      return null;
  }
}

/** The buttons a person sees, and why a disabled one is disabled. */
export function actionsFor(c: ActionContext, poll?: Poll): ActionView[] {
  const out: ActionView[] = [];
  const need = (ok: boolean, why: string) => (ok ? undefined : why);
  // a bet is placed and taken only before the event: afterwards the result can be known
  const betsOpen = c.phase === "waiting";
  const noWallet = need(c.signer, "Create or connect a wallet first.");

  if (betsOpen) {
    const early = need(c.now >= c.cancelBy, "Bets open once the question can no longer be taken back.");
    out.push({ id: "bet-yes", label: "Bet YES", enabled: c.signer, why: noWallet });
    out.push({ id: "bet-no", label: "Bet NO", enabled: c.signer, why: noWallet });
    out.push({
      id: "take",
      label: "Take an offer",
      enabled: c.signer && c.takeable > 0 && c.now >= c.cancelBy,
      why: noWallet ?? early ?? need(c.takeable > 0, "No open offers to take yet."),
    });
  }
  if (c.phase === "answerable") {
    out.push({ id: "answer", label: "Answer and post the bond", enabled: c.signer, why: noWallet });
  }
  if (c.phase === "challengeable") {
    const inTime = c.challengeBy === undefined || Math.max(c.now, c.wallNow ?? c.now) < c.challengeBy;
    out.push({
      id: "challenge",
      label: "Challenge this answer",
      enabled: c.signer && !c.isAnswerer && inTime,
      why: need(inTime, TOO_LATE_TO_CHALLENGE) ?? noWallet ?? need(!c.isAnswerer, "You gave this answer."),
    });
  }
  if (c.phase === "court-voting") {
    out.push({
      id: "vote",
      label: "Vote",
      enabled: c.signer && !c.voted,
      why: noWallet ?? need(!c.voted, "Your vote is in."),
    });
  }
  const label = nextStepLabel(c.phase, poll, c.uncounted ?? 0);
  if (label !== null) out.push({ id: "next", label, enabled: c.signer, why: noWallet });
  const unanswered = c.phase === "waiting" || c.phase === "lapsed" || c.phase === "answerable";
  if (unanswered && c.isRequester) {
    const ok = c.now < c.cancelBy || c.now > c.answerBy;
    out.push({
      id: "cancel-ask",
      label: "Take the question back",
      enabled: c.signer && ok,
      why: noWallet ?? need(ok, "It can be taken back only before bets open, or after the last moment to answer."),
    });
  }
  return out;
}

export const PHASE_LABEL: Record<Phase, string> = {
  waiting: "Waiting for the event",
  answerable: "Needs an answer",
  lapsed: "Not answered in time",
  challengeable: "Open to challenge",
  closable: "Ready to pay out",
  "court-draft": "Court is reading it",
  "court-voting": "Court is voting",
  "court-endable": "Votes are in; counting next",
  "court-tally": "Counting votes",
  "court-closable": "Court is ready to settle",
  final: "Settled",
};

/** The clock a card or page counts down, with the span it started from. */
export function deadlineOf(
  datum: AnswerDatum,
  poll: Poll | undefined,
  phase: Phase,
  now?: number,
): { label: string; at: number; total: number } | null {
  const { state, question, terms } = datum;
  switch (phase) {
    case "waiting":
      return { label: "event time", at: question.eventTime, total: Math.max(question.eventTime - question.cancelBy, 3_600_000) };
    case "answerable":
      return { label: "last moment to answer", at: question.answerBy, total: Math.max(question.answerBy - question.eventTime, 1) };
    case "challengeable":
      if (state.kind !== "answered") return null;
      {
        const end = state.at + terms.answerWindow;
        const by = end - CHALLENGE_LEAD_MS;
        return now === undefined || now < by
          ? { label: "left to challenge", at: by, total: terms.answerWindow - CHALLENGE_LEAD_MS }
          : { label: "too late to challenge; the window shuts", at: end, total: CHALLENGE_LEAD_MS };
      }
    case "court-draft": {
      if (!poll) return null;
      const { draftEnd } = phases(poll.datum);
      return { label: "court reads it", at: draftEnd, total: poll.datum.timingConfig.draftLength };
    }
    case "court-voting": {
      if (!poll) return null;
      const { votingEnd } = phases(poll.datum);
      return { label: "voting", at: votingEnd, total: poll.datum.timingConfig.votingLength };
    }
    case "court-tally": {
      if (!poll) return null;
      const { tallyEnd } = phases(poll.datum);
      return { label: "count", at: tallyEnd, total: poll.datum.timingConfig.tallyLength };
    }
    default:
      return null;
  }
}
