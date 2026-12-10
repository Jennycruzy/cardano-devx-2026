import type { BuiltTx, MeshWallet, UTxO } from "@meshsdk/core";
import { expect } from "vitest";

import { chainNow, lovelaceOf, slotStart } from "../src/context.js";
import {
  acceptDraft,
  createStakePositions,
  endVoting,
  findPoll,
  findPositions,
  findVotes,
  type Poll,
  phases,
  tally,
  vote,
} from "../src/dao.js";
import { dispute, finaliseByCourt, OPTION_OF } from "../src/court.js";
import { type Verdict } from "../src/data.js";
import {
  answer,
  ask,
  findQuestion,
  keyHashOf,
  payerAddress,
  requireQuestion,
} from "../src/questions.js";
import type { Deployment } from "../src/deploy.js";
import type { Env } from "./env.js";
import { type Actors, BOND, REWARD, FEE_BPS } from "./protocol.js";

export type World = { env: Env; deployment: Deployment; actors: Actors };

export const ctxOf = (w: World) => w.deployment.ctx;

/** Ask a question about something that has already happened, with a long answering time. */
export async function askNow(w: World, text = "Did the test run?"): Promise<string> {
  const now = await chainNow(w.env.fetcher);
  const { built, id } = await ask(ctxOf(w), w.actors.requester, {
    text,
    source: "the test log",
    eventTime: slotStart(w.env.builder, now - 5_000),
    voidRule: "void if the log is missing",
    requester: await payerAddress(ctxOf(w), w.actors.requester),
    reward: REWARD,
    answerBy: slotStart(w.env.builder, now + 3_600_000),
  });
  await w.env.send(built, "ask");
  return id;
}

export async function answerAs(w: World, id: string, verdict: Verdict): Promise<number> {
  const { built, at } = await answer(ctxOf(w), w.actors.answerer, id, {
    answer: verdict,
    evidenceUrl: "https://example.org/evidence",
  });
  await w.env.send(built, "answer");
  return at;
}

/** The judge's two positions: 100 to dispute, 200 to vote. */
export async function claimCourtStake(w: World): Promise<{ dispute: UTxO; vote: UTxO }> {
  const refs = await createStakePositions(ctxOf(w), w.actors.judge, [100n, 200n], async (built) => {
    await w.env.send(built, "create-stake-position");
  });
  const mine = await findPositions(ctxOf(w), keyHashOf(await payerAddress(ctxOf(w), w.actors.judge)));
  const pick = (r: { txHash: string; outputIndex: number }) =>
    mine.find((p) => p.utxo.input.txHash === r.txHash && p.utxo.input.outputIndex === r.outputIndex)!;
  return { dispute: pick(refs[0]!).utxo, vote: pick(refs[1]!).utxo };
}

export async function positionOf(w: World, utxo: UTxO) {
  const mine = await findPositions(ctxOf(w), keyHashOf(await payerAddress(ctxOf(w), w.actors.judge)));
  const found = mine.find(
    (p) => p.utxo.input.txHash === utxo.input.txHash && p.utxo.input.outputIndex === utxo.input.outputIndex,
  );
  if (!found) throw new Error("position not found");
  return found;
}

/** Every transaction needs the previous one to be seen: poll until the poll is. */
export async function pollOf(w: World, id: string): Promise<Poll> {
  const poll = await findPoll(ctxOf(w), id);
  if (!poll) throw new Error(`poll ${id} not found`);
  return poll;
}

/** Pays of the transaction `built` to `address`, in lovelace. */
export function paidTo(built: BuiltTx, address: string): bigint {
  return built.outputs
    .filter((o) => o.address === address)
    .reduce((sum, o) => sum + BigInt(o.value.lovelace ?? 0n), 0n);
}

export async function expectFinal(w: World, id: string, verdict: Verdict, how: string) {
  const q = await requireQuestion(ctxOf(w), id);
  expect(q.datum.state.kind).toBe("final");
  if (q.datum.state.kind === "final") {
    expect(q.datum.state.answer).toBe(verdict);
    expect(q.datum.state.how).toBe(how);
  }
  expect(lovelaceOf(q.utxo)).toBe(q.datum.terms.recordAda);
}

/**
 * The spike: one real dispute from Ask to the court's verdict.
 * Ask, wrong Answer, Dispute (our spend, the court's stake spend and the
 * poll mint in one transaction), AcceptDraft, a vote from a second position,
 * EndVotingStage, TallyVotes, then EndProposal + the effect + FinaliseByCourt
 * in one transaction.
 */
export async function disputeToVerdict(w: World, chosen: Verdict = "no"): Promise<{
  id: string;
  disputeTx: BuiltTx;
  finaliseTx: BuiltTx;
}> {
  const ctx = ctxOf(w);
  const { env, actors } = w;
  const id = await askNow(w);
  await answerAs(w, id, "yes"); // the answer is wrong on purpose

  const positions = await claimCourtStake(w);

  const disputerAddress = await payerAddress(ctx, actors.judge);
  const before = await env.fetcher.fetchAddressUTxOs(disputerAddress);
  void before;
  const { built: disputeTx, pollId } = await dispute(ctx, actors.judge, id, await positionOf(w, positions.dispute));
  await env.send(disputeTx, "dispute");

  let poll = await pollOf(w, pollId);
  await env.send(await acceptDraft(ctx, actors.keeper, poll), "accept-draft");

  poll = await pollOf(w, pollId);
  const { built: voteTx } = await vote(ctx, actors.judge, poll, await positionOf(w, positions.vote), OPTION_OF[chosen]);
  await env.send(voteTx, "vote");

  await env.waitUntil(phases(poll.datum).votingEnd);
  poll = await pollOf(w, pollId);
  await env.send(await endVoting(ctx, actors.keeper, poll), "end-voting");

  poll = await pollOf(w, pollId);
  await env.send(await tally(ctx, actors.keeper, poll, await findVotes(ctx, pollId)), "tally");

  await env.waitUntil(phases(poll.datum).tallyEnd);
  const { built: finaliseTx, verdict } = await finaliseByCourt(ctx, actors.keeper, id);
  expect(verdict).toBe(chosen);
  await env.send(finaliseTx, "finalise-by-court");
  return { id, disputeTx, finaliseTx };
}

export async function checkCourtPayout(w: World, id: string, finaliseTx: BuiltTx, winner: MeshWallet) {
  const q = await requireQuestion(ctxOf(w), id);
  const fee = (REWARD * BigInt(FEE_BPS)) / 10_000n;
  const winnerAddress = await payerAddress(ctxOf(w), winner);
  expect(paidTo(finaliseTx, winnerAddress)).toBeGreaterThanOrEqual(2n * BOND + REWARD - fee);
  expect(q.datum.state.kind).toBe("final");
  void findQuestion;
}
