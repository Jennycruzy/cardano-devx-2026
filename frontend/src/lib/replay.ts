// When the demo bot's next wrong answer can be challenged, for a visitor who
// arrives too late for the current one.

import type { AnswerDatum } from "@off/data";

/** The demo bot's questions all start with this. */
export const DEMO_PREFIX = /^Demo: faked result/;

/** The bot answers a little after the event time, once a block has taken its answer. */
const ANSWER_DELAY_MS = 60_000;

/**
 * When the next demo question gets its wrong answer: the earliest event time
 * of a demo question still waiting for one, plus the bot's usual delay.
 * Undefined when none is waiting.
 */
export function nextFakeAt(questions: readonly { datum: AnswerDatum }[], now: number): number | undefined {
  const times = questions
    .filter((q) => q.datum.state.kind === "open" && DEMO_PREFIX.test(q.datum.question.text))
    .map((q) => Math.max(q.datum.question.eventTime, now) + ANSWER_DELAY_MS);
  return times.length > 0 ? Math.min(...times) : undefined;
}

/** Whole minutes from `now` to `at`, at least one. */
export const minutesUntil = (at: number, now: number) => Math.max(1, Math.ceil((at - now) / 60_000));

/** What a newcomer needs before the cutoff: a wallet, test ADA, and stake locked. */
export const ONBOARDING_MS = 4 * 60_000;

/**
 * Whether the current wrong answer can no longer be challenged in time:
 * past the last moment to challenge, or too close to it for a visitor who
 * still has to make a wallet and lock stake.
 */
export function tooLateFor(challengeBy: number, now: number, ready: boolean): boolean {
  return now >= challengeBy || (!ready && challengeBy - now < ONBOARDING_MS);
}
