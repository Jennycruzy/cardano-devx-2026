import type { AnswerDatum } from "@off/data";
import type { Poll } from "@off/dao";
import { phases } from "@off/dao";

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

export function phaseOf(datum: AnswerDatum, poll: Poll | undefined, now: number): Phase {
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
};

/** The label of the "run next step" button for a phase, or null when there is nothing to run. */
export function nextStepLabel(phase: Phase, poll: Poll | undefined): string | null {
  switch (phase) {
    case "closable":
      return "Pay out the unchallenged answer";
    case "court-draft":
      return "Open the vote";
    case "court-endable":
      return "Close the vote";
    case "court-tally":
      return "Count the votes";
    case "court-closable":
      return poll === undefined || poll.datum.status.kind !== "Tally" ? "Close the court" : "Settle by the court's result";
    default:
      return null;
  }
}

/** The buttons a person sees, and why a disabled one is disabled. */
export function actionsFor(c: ActionContext, poll?: Poll): ActionView[] {
  const out: ActionView[] = [];
  const need = (ok: boolean, why: string) => (ok ? undefined : why);
  const betsOpen = c.phase !== "final" && c.phase !== "lapsed";
  const noWallet = need(c.signer, "Create or connect a wallet first.");

  if (betsOpen && c.phase !== "closable" && !c.phase.startsWith("court-")) {
    out.push({ id: "bet-yes", label: "Bet YES", enabled: c.signer, why: noWallet });
    out.push({ id: "bet-no", label: "Bet NO", enabled: c.signer, why: noWallet });
    out.push({
      id: "take",
      label: "Take an offer",
      enabled: c.signer && c.takeable > 0,
      why: noWallet ?? need(c.takeable > 0, "No open offers to take yet."),
    });
  }
  if (c.phase === "answerable") {
    out.push({ id: "answer", label: "Answer and post the bond", enabled: c.signer, why: noWallet });
  }
  if (c.phase === "challengeable") {
    out.push({
      id: "challenge",
      label: "Challenge this answer",
      enabled: c.signer && !c.isAnswerer,
      why: noWallet ?? need(!c.isAnswerer, "You gave this answer."),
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
  const label = nextStepLabel(c.phase, poll);
  if (label !== null) out.push({ id: "next", label, enabled: c.signer, why: noWallet });
  if ((c.phase === "waiting" || c.phase === "lapsed" || c.phase === "answerable") && c.isRequester) {
    out.push({ id: "cancel-ask", label: "Take the question back", enabled: c.signer });
  }
  return out;
}
