import { findBets, type BetUtxo } from "@off/bet";
import { listPolls, type Poll } from "@off/dao";
import { listQuestions, type QuestionUtxo } from "@off/questions";

import type { Protocol } from "./protocol";

/** Everything the pages read from chain at one moment. */
export type Snapshot = {
  questions: QuestionUtxo[];
  polls: Poll[];
  bets: BetUtxo[];
  /** Chain time in ms when read: the clock countdowns run from. */
  chainTime: number;
  readAt: number;
};

export async function readSnapshot(p: Protocol): Promise<Snapshot> {
  const [questions, polls, bets, tip] = await Promise.all([
    listQuestions(p.ctx),
    listPolls(p.ctx),
    p.market ? findBets(p.ctx, p.market) : Promise.resolve([]),
    p.provider.get("blocks/latest"),
  ]);
  return { questions, polls, bets, chainTime: Number(tip.time) * 1000, readAt: Date.now() };
}

/** Questions that are not yet settled, soonest event first. */
export function liveQuestions(s: Snapshot): QuestionUtxo[] {
  return s.questions
    .filter((q) => q.datum.state.kind !== "final")
    .sort((a, b) => a.datum.question.eventTime - b.datum.question.eventTime);
}

export const settledQuestions = (s: Snapshot): QuestionUtxo[] =>
  s.questions
    .filter((q) => q.datum.state.kind === "final")
    .sort((a, b) => b.datum.question.eventTime - a.datum.question.eventTime);

export const pollOf = (s: Snapshot, q: QuestionUtxo): Poll | undefined =>
  q.datum.state.kind === "disputed"
    ? s.polls.find((p) => p.id === (q.datum.state as { proposalId: string }).proposalId)
    : undefined;

export const betsOn = (s: Snapshot, id: string): BetUtxo[] => s.bets.filter((b) => b.datum.questionId === id);

export type Offer = Extract<BetUtxo["datum"], { kind: "offer" }>;
export const offersOn = (s: Snapshot, id: string, now: number): (BetUtxo & { datum: Offer })[] =>
  betsOn(s, id).filter((b): b is BetUtxo & { datum: Offer } => b.datum.kind === "offer" && b.datum.takerBy > now);
