import {
  createProposalParts,
  endProposalParts,
  nftNameFromRef,
  type ProposalDatum,
  rejectDraftParts,
  type StakePositionDatum,
} from "@contracts-library/meshjs";
import { type BuiltTx, toMeshUtxo, validity } from "@meshsdk/core";

import { assertTimingFits, build, chainNow, nowOf, type Payer, type ProtocolContext, slotStart } from "./context.js";
import { decodeCourtSettings } from "./dao-data.js";
import {
  findCourtSettings,
  findPoll,
  type Poll,
  pollBurnConfirmed,
  phases,
  type Position,
  winnerOf,
} from "./dao.js";
import { type Verdict, type State, effectOfVerdict } from "./data.js";
import {
  addLovelace,
  feeOf,
  payerAddress,
  payout,
  recordOutput,
  requireQuestion,
  questionOutput,
  spendQuestion,
} from "./questions.js";

// The court's actions on a question: challenge an answer (which opens a poll),
// settle by the poll's verdict, or settle a poll that reached no verdict.

/** Index of each verdict among a poll's options. */
export const OPTION_OF: Record<Verdict, number> = { yes: 0, no: 1, void: 2 };

const VERDICTS: Verdict[] = ["yes", "no", "void"];

/**
 * Challenge an answer and open a court poll in the same transaction. The
 * disputer adds an equal bond and backs the poll with `position`, a stake
 * position of their own that holds at least the court's create threshold.
 * Returns the unsigned transaction and the id of the new poll.
 */
export async function dispute(
  ctx: ProtocolContext,
  payer: Payer,
  id: string,
  position: Position,
  now?: number,
): Promise<{ built: BuiltTx; pollId: string }> {
  const q = await requireQuestion(ctx, id);
  const { state, terms } = q.datum;
  if (state.kind !== "answered") throw new Error("only an answered question can be disputed");
  const t = now ?? (await nowOf(ctx));
  // The court's own settings decide the poll, not what this client was told.
  const court = decodeCourtSettings((await findCourtSettings(ctx)).output.plutusData!);
  assertTimingFits(ctx.timing, terms, court.timings);
  const startTime = disputeUntil(ctx, t, state.at + terms.answerWindow);
  const pollId = nftNameFromRef({
    txHash: position.utxo.input.txHash,
    outputIndex: position.utxo.input.outputIndex,
  });
  const { thresholds, timings } = court;
  const stakeDatum: StakePositionDatum = {
    ...position.datum,
    locks: [
      { proposalId: pollId, unlockTime: startTime + timings.draftLength, stake: position.stake },
      ...position.datum.locks,
    ],
  };
  const proposalDatum: ProposalDatum = {
    thresholds,
    timingConfig: timings,
    startTime,
    status: { kind: "Draft", cosigningStake: position.stake },
    results: [terms.effectYes, terms.effectNo, terms.effectVoid],
  };
  const disputer = await payerAddress(ctx, payer);
  const next: State = {
    kind: "disputed",
    answer: state.answer,
    answerer: state.answerer,
    disputer,
    at: state.at,
    evidenceUrl: state.evidenceUrl,
    proposalId: pollId,
  };
  const built = await build(
    ctx,
    [
      spendQuestion(ctx, q, { kind: "dispute" }),
      questionOutput(ctx, q.datum, next, addLovelace(q.utxo.output.amount, terms.bond)),
      withLedgerMinimum(
        createProposalParts({
          proposalScript: ctx.scripts.proposal,
          stakeScript: ctx.scripts.stake,
          stakeUtxo: position.utxo,
          stakeDatum,
          settingsUtxo: await findCourtSettings(ctx),
          proposalDatum,
          validFrom: t,
          validUntil: startTime,
          networkId: ctx.networkId,
        }),
        pollId,
      ),
    ],
    payer,
  );
  assertPollAda(built, pollId);
  return { built, pollId };
}

/**
 * The upper end of a challenge's validity, which is also when its poll
 * starts. The validator takes a challenge only if that end is strictly before
 * `windowEnd`, so it is the dispute window or the last slot before the
 * window shuts, whichever is sooner. With less than the lead time left there
 * is no time for a block to take it, and the challenge is refused here.
 */
export function disputeUntil(ctx: ProtocolContext, now: number, windowEnd: number): number {
  const left = windowEnd - now;
  if (left < ctx.timing.disputeLeadMs) {
    throw new Error(
      `too late to challenge: the challenge window shuts in ${Math.max(0, Math.ceil(left / 1000))} s, too soon for a block to take the challenge`,
    );
  }
  return slotStart(ctx.builder, Math.min(now + ctx.timing.disputeTtlMs, windowEnd - 1));
}

/** The most ada a poll output may hold (the validator's own cap). */
export const MAX_POLL_ADA = 5_000_000n;

type Entry = Parameters<typeof build>[1];

/**
 * The library fixes the poll output at 2 ada whatever its datum weighs. Drop
 * that figure from the output so the builder works out the ledger's minimum
 * for it (the datum carries three effect hashes and the thresholds).
 */
export function withLedgerMinimum(parts: readonly unknown[], _pollId: string): Entry {
  let patched = 0;
  const out = parts.map((part) => {
    const p = part as { kind?: string; label?: string; output?: { amount: Record<string, unknown> } };
    if (p?.kind !== "output" || p.label !== "proposal" || !p.output) return part;
    const { coin: _coin, ...amount } = p.output.amount;
    patched++;
    return { ...p, output: { ...p.output, amount } };
  });
  // a library that stops labelling or fixing the output would leave the 2 ada in place
  if (patched !== 1) throw new Error(`expected one poll output to size for its datum, found ${patched}`);
  return out as unknown as Entry;
}

/** The poll output holds the ledger's minimum for it, and no more than the validator allows. */
function assertPollAda(built: BuiltTx, pollId: string): void {
  const poll = built.outputs.find((o) => Object.keys(o.value).some((unit) => unit.endsWith(pollId)));
  if (!poll) throw new Error("the transaction has no poll output");
  const ada = BigInt(poll.value.lovelace ?? 0);
  if (ada > MAX_POLL_ADA) throw new Error(`the poll output holds ${ada} lovelace, over the ${MAX_POLL_ADA} the validator allows`);
}

/** When a disputed question whose poll is gone may expire: the answer, the answer window, then the court's time twice. */
export function overdueAfter(answeredAt: number, terms: { answerWindow: number; maxCourt: number }): number {
  return answeredAt + terms.answerWindow + 2 * terms.maxCourt;
}

async function disputedPoll(ctx: ProtocolContext, proposalId: string): Promise<Poll> {
  const poll = await findPoll(ctx, proposalId);
  if (poll === undefined) throw new Error(`poll ${proposalId} is not open`);
  return poll;
}

/**
 * The effect script the question's own terms name for `verdict`. A question
 * keeps the terms it was asked under, so this is what its court must end with,
 * not whatever this deployment derives today.
 */
function effectNamedBy(
  ctx: ProtocolContext,
  terms: { effectYes: string; effectNo: string; effectVoid: string },
  verdict: Verdict,
) {
  const named = { yes: terms.effectYes, no: terms.effectNo, void: terms.effectVoid }[verdict];
  const script = Object.values(ctx.scripts.effects).find((e) => e.hash === named);
  if (script === undefined) {
    throw new Error(`the question's terms name effect ${named} for ${verdict}, which this deployment does not have`);
  }
  return script;
}

/**
 * Settle a disputed question by its poll's verdict, in the same transaction
 * that ends the poll. The poll must be past its tally stage with a winner.
 * The winner of the question takes both bonds and the reward less the fee.
 */
export async function finaliseByCourt(
  ctx: ProtocolContext,
  payer: Payer,
  id: string,
  now?: number,
): Promise<{ built: BuiltTx; verdict: Verdict }> {
  const q = await requireQuestion(ctx, id);
  const { state, terms, question } = q.datum;
  if (state.kind !== "disputed") throw new Error("the question is not disputed");
  const poll = await disputedPoll(ctx, state.proposalId);
  const option = winnerOf(poll.datum);
  if (option === null) throw new Error("the poll has no winner; settle it with expire");
  const verdict = VERDICTS[option]!;
  const validFrom = now ?? (await chainNow(ctx.fetcher));
  const fee = feeOf(question.reward, terms.feeBps);
  const winner = verdict === state.answer ? state.answerer : state.disputer;
  const final: State = { kind: "final", answer: verdict, evidenceUrl: state.evidenceUrl, how: "court" };
  const built = await build(
    ctx,
    [
      spendQuestion(ctx, q, { kind: "finaliseByCourt" }),
      recordOutput(ctx, q, final),
      payout(winner, 2n * terms.bond + question.reward - fee, id),
      fee > 0n && payout(terms.feeAddress, fee, id),
      endProposalParts({
        script: ctx.scripts.proposal,
        proposalUtxo: poll.utxo,
        datum: poll.datum,
        validFrom,
        winnerEffect: { script: effectNamedBy(ctx, terms, verdict) },
      }),
    ],
    payer,
  );
  return { built, verdict };
}

/**
 * Settle a disputed question whose poll reached no verdict: the draft was
 * never accepted (rejected), or the poll ended with no winner (no votes, a
 * tie, or too few). Both bonds go to the sink, the reward returns to the
 * requester, and the question is recorded as void.
 */
export async function expire(
  ctx: ProtocolContext,
  payer: Payer,
  id: string,
  now?: number,
): Promise<BuiltTx> {
  const q = await requireQuestion(ctx, id);
  const { state, terms, question } = q.datum;
  if (state.kind !== "disputed") throw new Error("the question is not disputed");
  const poll = await findPoll(ctx, state.proposalId);
  const validFrom = now ?? (await chainNow(ctx.fetcher));
  const final: State = { kind: "final", answer: "void", evidenceUrl: state.evidenceUrl, how: "expired" };
  let closing: unknown = false;
  if (poll === undefined) {
    // The poll is gone. Only a poll the chain's history shows as burned may
    // be treated as closed on its own: an indexer that does not list the poll
    // proves nothing, and sending the bonds to the sink on a gap would punish
    // two honest parties.
    if (!(await pollBurnConfirmed(ctx, state.proposalId))) {
      throw new Error(
        `poll ${state.proposalId} is not listed, but its burn is not confirmed on chain; refusing to expire the question`,
      );
    }
    // The question may still end once the court's time and a grace period
    // of the same length are over.
    const overdue = overdueAfter(state.at, terms);
    if (validFrom < overdue) {
      throw new Error(`the poll is gone; the question expires after ${overdue}, it is ${validFrom}`);
    }
    closing = validity({ from: overdue });
  } else {
    const spec = {
      script: ctx.scripts.proposal,
      proposalUtxo: poll.utxo,
      datum: poll.datum,
      validFrom,
    };
    closing = poll.datum.status.kind === "Draft" ? rejectDraftParts(spec) : endProposalParts(spec);
  }
  return build(
    ctx,
    [
      spendQuestion(ctx, q, { kind: "expire" }),
      recordOutput(ctx, q, final),
      payout(terms.sinkAddress, 2n * terms.bond, id),
      question.reward > 0n && payout(question.requester, question.reward, id),
      closing,
    ] as Entry,
    payer,
  );
}


