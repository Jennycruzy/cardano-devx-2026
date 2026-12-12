// When the bots act. Pure functions of the clock and what is already on chain,
// so a restart never repeats a round.

export const MINUTE = 60_000;

export type AskPlan = {
  /** The shortest wait between two batches of questions. */
  everyMs: number;
  /** How far ahead the questions of a batch are due, in minutes. */
  leadsMin: number[];
};

export const DEFAULT_PLAN: AskPlan = { everyMs: 2 * 60 * MINUTE, leadsMin: [150, 210, 270] };

/**
 * Whether a new batch is due. The last batch is known from the chain by the
 * latest event time among the bot's questions: a batch's latest event is
 * its last lead after the batch was made.
 */
export function batchDue(now: number, latestEvent: number | undefined, plan: AskPlan = DEFAULT_PLAN): boolean {
  if (latestEvent === undefined) return true;
  const lastLead = Math.max(...plan.leadsMin) * MINUTE;
  return now >= latestEvent - lastLead + plan.everyMs;
}

/** The event times of a batch made at `now`, each at a whole minute. */
export function batchTimes(now: number, plan: AskPlan = DEFAULT_PLAN): number[] {
  return plan.leadsMin.map((m) => Math.ceil((now + m * MINUTE) / MINUTE) * MINUTE);
}

/** The first moment bets can be taken: a quarter of an hour after the question is asked, never after the event. */
export function cancelByFor(now: number, eventTime: number, afterMs = 15 * MINUTE): number {
  return Math.min(eventTime, now + afterMs);
}

/**
 * The replay bot asks a new demo question this often. A wrong answer can be
 * challenged for ten minutes, so a new one every six keeps at least one
 * open at all times, even when a round runs a little late.
 */
export const REPLAY_EVERY_MS = 6 * MINUTE;

export function replayDue(now: number, latestReplayEvent: number | undefined, leadMs: number, everyMs = REPLAY_EVERY_MS): boolean {
  if (latestReplayEvent === undefined) return true;
  return now >= latestReplayEvent - leadMs + everyMs;
}

/** A question may be answered from its time until the last moment to answer. */
export const answerable = (now: number, eventTime: number, answerBy: number) => now >= eventTime && now < answerBy;

/**
 * What the answer bot's wallet sends back to the question bot's wallet: the
 * rewards it has earned, so the board can run for days. Nothing unless it
 * holds well over what it keeps for bonds.
 */
export function recycleAmount(balance: bigint, keep: bigint, minimum: bigint): bigint {
  const spare = balance - keep;
  return spare >= minimum ? spare : 0n;
}

/**
 * An offer the second bot wallet may take: bets open at the question's cancel
 * time, a slot later at the earliest, and an offer can only be taken before the
 * event, with `leadMs` to spare for the transaction to land.
 */
export function matchable(now: number, q: { cancelBy: number; eventTime: number }, takerBy: number, leadMs = 60_000, slotMs = 25_000): boolean {
  return now >= q.cancelBy + slotMs && now + leadMs <= Math.min(q.eventTime, takerBy);
}
