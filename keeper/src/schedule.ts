// When the bots act. Pure functions of the clock and what is already on chain,
// so a restart never repeats a round.

export const MINUTE = 60_000;

export type AskPlan = {
  /** The shortest wait between two batches of questions. */
  everyMs: number;
  /** How far ahead the questions of a batch are due, in minutes. */
  leadsMin: number[];
};

export const DEFAULT_PLAN: AskPlan = { everyMs: 2 * 60 * MINUTE, leadsMin: [30, 60, 90] };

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

/** The first moment bets can be taken: an hour before the event, but never in the past. */
export function cancelByFor(now: number, eventTime: number, beforeMs = 60 * MINUTE): number {
  return Math.min(eventTime, Math.max(now, eventTime - beforeMs));
}

/** The replay bot keeps one question open about every hour. */
export const REPLAY_EVERY_MS = 60 * MINUTE;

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
