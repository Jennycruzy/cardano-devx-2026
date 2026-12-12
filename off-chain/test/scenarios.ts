import {
  type BuiltTx,
  guard,
  mint,
  output,
  spend,
} from "@meshsdk/core";
import { endProposalParts } from "@contracts-library/meshjs";
import { expect } from "vitest";

import { chainNow, lovelaceOf, quantityOf, slotCeil, slotStart } from "../src/context.js";
import { dispute, expire, finaliseByCourt, OPTION_OF, overdueAfter } from "../src/court.js";
import {
  acceptDraft,
  closeAndCount,
  createStakePositions,
  endVoting,
  findPoll,
  findPositions,
  findVotes,
  proposalAddress,
  type Poll,
  phases,
  type Position,
  tally,
  vote,
} from "../src/dao.js";
import {
  authorityScripts,
  betDues,
  betMarket,
  type BetMarket,
  type BetUtxo,
  cancelBet,
  findBets,
  offer,
  registerAuthority,
  settle,
  take,
  vouch,
} from "../src/bet.js";
import { actionToData, datumToData, type State, type Verdict } from "../src/data.js";
import {
  answer,
  ask,
  cancelAsk,
  feeOf,
  finaliseUnchallenged,
  keyHashOf,
  payerAddress,
  requireQuestion,
  questionUnit,
  answerAddress,
} from "../src/questions.js";
import {
  applyTerms,
  closeSettings,
  fetchSettings,
  proposeTerms,
} from "../src/settings.js";
import { COURT_TOKEN_CAP, poolLine } from "./protocol.js";
import { claimCourtStake, CLAIM_AMOUNT, COURT_TOKEN_NAME, courtTokenScript } from "../src/court-token.js";
import type { Env } from "./env.js";
import { type Actors, ANSWER_WINDOW, BOND, COURT, newActors, type Protocol, REWARD } from "./protocol.js";

/** The promise must fail, and for the stated reason: its message must match `expected`. */
export async function failsWith(label: string, expected: string | RegExp, promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (err) {
    const message = String((err as Error).message ?? err);
    console.log(`${label}: ${message.slice(0, 400)}`);
    const matches = typeof expected === "string" ? message.includes(expected) : expected.test(message);
    if (!matches) throw new Error(`${label}: failed for another reason than ${expected}: ${message.slice(0, 400)}`);
    return message;
  }
  throw new Error(`${label}: expected a failure, but it succeeded`);
}

export type World = { env: Env; protocol: Protocol; actors: Actors };

export const ctxOf = (w: World) => w.protocol.deployment.ctx;

export async function worldFor(env: Env, protocol: Protocol): Promise<World> {
  return { env, protocol, actors: await newActors(env, protocol) };
}

const fee = feeOf(REWARD, 200);

/** What the questions in a run look like. `max` fills every field to its limit. */
export type Size = "normal" | "max";

async function questionFields(w: World, size: Size) {
  return size === "max"
    ? {
        text: "q".repeat(256),
        source: "s".repeat(128),
        voidRule: "v".repeat(128),
        evidenceUrl: "https://example.org/" + "e".repeat(108),
      }
    : {
        text: "Did the test run?",
        source: "the test log",
        voidRule: "void if the log is missing",
        evidenceUrl: "https://example.org/evidence",
      };
}

/** Ask a question about something that has already happened. */
export async function askNow(w: World, size: Size = "normal"): Promise<string> {
  const ctx = ctxOf(w);
  const now = await chainNow(w.env.fetcher);
  const fields = await questionFields(w, size);
  const { built, id } = await ask(ctx, w.actors.requester, {
    text: fields.text,
    source: fields.source,
    eventTime: slotStart(w.env.builder, now - 5_000),
    cancelBy: slotStart(w.env.builder, now - 5_000),
    voidRule: fields.voidRule,
    requester: await payerAddress(ctx, w.actors.requester),
    reward: REWARD,
    answerBy: slotStart(w.env.builder, now + 3_600_000),
  });
  await w.env.send(built, "ask");
  return id;
}

/**
 * Ask a question whose event is a minute away and can already be bet on, so
 * an offer can be taken before the event; `afterEvent` then waits for the
 * event so it can be answered.
 */
export async function askBettable(w: World, size: Size = "normal"): Promise<string> {
  const ctx = ctxOf(w);
  const now = await chainNow(w.env.fetcher);
  const fields = await questionFields(w, size);
  const { built, id } = await ask(ctx, w.actors.requester, {
    text: fields.text,
    source: fields.source,
    eventTime: slotStart(w.env.builder, now + 60_000),
    cancelBy: slotStart(w.env.builder, now - 5_000),
    voidRule: fields.voidRule,
    requester: await payerAddress(ctx, w.actors.requester),
    reward: REWARD,
    answerBy: slotStart(w.env.builder, now + 3_600_000),
  });
  await w.env.send(built, "ask");
  return id;
}

/** Wait until a question's event has passed, so it can be answered. */
export async function afterEvent(w: World, id: string): Promise<void> {
  const q = await requireQuestion(ctxOf(w), id);
  await w.env.waitUntil(q.datum.question.eventTime + 1_000);
}

export async function answerAs(w: World, id: string, verdict: Verdict, size: Size = "normal"): Promise<number> {
  const fields = await questionFields(w, size);
  const { built, at } = await answer(ctxOf(w), w.actors.answerer, id, {
    answer: verdict,
    evidenceUrl: fields.evidenceUrl,
  });
  await w.env.send(built, "answer");
  return at;
}

/** Stake positions for the judge, one per amount. */
export async function stakePositions(w: World, ...amounts: bigint[]): Promise<Position[]> {
  const ctx = ctxOf(w);
  const refs = await createStakePositions(ctx, w.actors.judge, amounts, async (built) => {
    await w.env.send(built, "create-stake-position");
  });
  const mine = await findPositions(ctx, keyHashOf(await payerAddress(ctx, w.actors.judge)));
  return refs.map((r) => {
    const found = mine.find((p) => p.utxo.input.txHash === r.txHash && p.utxo.input.outputIndex === r.outputIndex);
    if (!found) throw new Error("position not found");
    return found;
  });
}

export async function pollOf(w: World, id: string): Promise<Poll> {
  const poll = await findPoll(ctxOf(w), id);
  if (!poll) throw new Error(`poll ${id} not found`);
  return poll;
}

/** Lovelace the transaction pays to `address`. */
export function paidTo(built: BuiltTx, address: string): bigint {
  return built.outputs
    .filter((o) => o.address === address)
    .reduce((sum, o) => sum + BigInt(o.value.lovelace ?? 0n), 0n);
}

/** The lovelace held at `address` on the chain right now. */
export async function lovelaceAt(env: Env, address: string): Promise<bigint> {
  const utxos = await env.fetcher.fetchAddressUTxOs(address);
  return utxos.reduce((sum, u) => sum + lovelaceOf(u), 0n);
}

/** What a transaction put on chain at `address`, read from the chain by its hash (other transactions to the same address do not count). */
export async function createdAt(env: Env, txHash: string, address: string): Promise<bigint> {
  const outputs = await env.fetcher.fetchUTxOs(txHash);
  return outputs.filter((u) => u.output.address === address).reduce((sum, u) => sum + lovelaceOf(u), 0n);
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

/** The ledger's limits for one transaction, on the devnet as on mainnet. */
export const LIMITS = { size: 16_384, mem: 14_000_000n, steps: 10_000_000_000n };

/** Print a transaction's size and execution units, and check them against the limits. */
export function inLimits(label: string, built: BuiltTx): void {
  const size = built.tx.length / 2;
  const ex = built.exUnits as { mem: bigint | number; steps: bigint | number };
  const mem = BigInt(ex.mem);
  const steps = BigInt(ex.steps);
  console.log(
    `${label}: ${size} of ${LIMITS.size} bytes, memory ${mem} of ${LIMITS.mem}, steps ${steps} of ${LIMITS.steps}`,
  );
  expect(size).toBeLessThan(LIMITS.size);
  expect(mem).toBeLessThan(LIMITS.mem);
  expect(steps).toBeLessThan(LIMITS.steps);
}

// ------------------------------------------------------------ the scenarios

/** nobody challenges; the answerer is paid once the window closes. */
export async function unchallenged(w: World) {
  const ctx = ctxOf(w);
  const id = await askNow(w);
  const at = await answerAs(w, id, "yes");

  // too early: the window is still open
  await expect(
    w.env.send(await finaliseUnchallenged(ctx, w.actors.keeper, id), "early-finalise"),
  ).rejects.toThrow(/not valid yet|the submitter's error/); // a node gives no readable reason

  await w.env.waitUntil(at + ANSWER_WINDOW);
  const built = await finaliseUnchallenged(ctx, w.actors.keeper, id);
  const answerer = await payerAddress(ctx, w.actors.answerer);
  const answererBefore = await lovelaceAt(w.env, answerer);
  await w.env.send(built, "finalise-unchallenged");
  await expectFinal(w, id, "yes", "unchallenged");
  expect(paidTo(built, answerer)).toBeGreaterThanOrEqual(BOND + REWARD - fee);
  expect(paidTo(built, w.protocol.feeAddress)).toBe(fee);
  // and what the chain now holds for them
  expect((await lovelaceAt(w.env, answerer)) - answererBefore).toBe(BOND + REWARD - fee);
  // the fee, as the chain holds it from this transaction (scenarios share the fee address, so its balance is not a fair measure)
  expect(await createdAt(w.env, built.txHash, w.protocol.feeAddress)).toBe(fee);
  return id;
}

/** Ask a question about something that has not happened yet. */
async function askLater(w: World): Promise<string> {
  const ctx = ctxOf(w);
  const now = await chainNow(w.env.fetcher);
  const { built: askTx, id } = await ask(ctx, w.actors.requester, {
    text: "Will it rain?",
    source: "the weather office",
    eventTime: slotStart(w.env.builder, now + 3_600_000),
    cancelBy: slotStart(w.env.builder, now + 40_000),
    voidRule: "void if unclear",
    requester: await payerAddress(ctx, w.actors.requester),
    reward: REWARD,
    answerBy: slotStart(w.env.builder, now + 7_200_000),
  });
  await w.env.send(askTx, "ask");
  return id;
}

/** A requester takes back a question nobody answered: it stays as a void record. */
export async function cancelled(w: World) {
  const ctx = ctxOf(w);
  const id = await askLater(w);
  const requester = await payerAddress(ctx, w.actors.requester);
  const before = await lovelaceAt(w.env, requester);
  const built = await cancelAsk(ctx, w.actors.requester, id);
  await w.env.send(built, "cancel-ask");
  await expectFinal(w, id, "void", "cancelled");
  // the requester signed and paid the fee, so it holds the reward back less that fee at most
  expect((await lovelaceAt(w.env, requester)) - before).toBeGreaterThan(REWARD - 2_000_000n);
}

/**
 * A bet can not rest on a question that can still be taken back: taking opens
 * at the cancel time, and from then on the question can not be cancelled.
 */
export async function betsOpenWhereCancellingEnds(w: World) {
  const ctx = ctxOf(w);
  const market = marketOf(w);
  const id = await askLater(w);
  const q = await requireQuestion(ctx, id);
  const takerBy = (await chainNow(w.env.fetcher)) + 3_600_000;
  const made = await offer(ctx, market, w.actors.requester, { questionId: id, side: "yes", stake: STAKE, takerBy });
  await w.env.send(made, "bet-offer");
  const listed = await betCreatedBy(w, market, made.txHash);
  await expect(take(ctx, market, w.actors.keeper, listed)).rejects.toThrow(/cancel time/);
  await w.env.waitUntil(q.datum.question.cancelBy + 1_000);
  const { built } = await take(ctx, market, w.actors.keeper, listed);
  await w.env.send(built, "bet-take");
  await expect(cancelAsk(ctx, w.actors.requester, id)).rejects.toThrow(/cancel time has passed/);
}

/** What the court needs before it can decide: a disputed answer and the poll. */
async function openDispute(w: World, size: Size, positions: bigint[], asked?: string) {
  const ctx = ctxOf(w);
  const id = asked ?? (await askNow(w, size));
  await answerAs(w, id, "yes", size); // the answer is wrong on purpose
  const held = await stakePositions(w, ...positions);
  const { built: disputeTx, pollId } = await dispute(ctx, w.actors.judge, id, held[0]!);
  await w.env.send(disputeTx, "dispute");
  // the poll sits at the court's own address, without a stake part, holding a small deposit
  const poll = await pollOf(w, pollId);
  expect(poll.utxo.output.address).toBe(proposalAddress(ctx));
  expect(lovelaceOf(poll.utxo)).toBeLessThanOrEqual(5_000_000n);
  return { id, pollId, held, disputeTx };
}

/** A dispute taken as far as a tallied poll: voted, ended, counted, waiting for its tally stage to close. */
export async function courtUntilTallied(w: World, chosen: Verdict, size: Size = "normal", asked?: string, together = false) {
  const ctx = ctxOf(w);
  const { actors, env } = w;
  const { id, pollId, held, disputeTx } = await openDispute(w, size, [100n, 200n], asked);

  await env.send(await acceptDraft(ctx, actors.keeper, await pollOf(w, pollId)), "accept-draft");

  let poll = await pollOf(w, pollId);
  const voter = (await findPositions(ctx, keyHashOf(await payerAddress(ctx, actors.judge)))).find(
    (p) => p.utxo.input.txHash === held[1]!.utxo.input.txHash,
  )!;
  const { built: voteTx } = await vote(ctx, actors.judge, poll, voter, OPTION_OF[chosen]);
  await env.send(voteTx, "vote");

  const { votingEnd, tallyEnd } = phases(poll.datum);
  await env.waitUntil(votingEnd);
  if (together) {
    // closed from the end of voting itself, counted on the closing's own output before the chain has it, sent together
    const txs = await closeAndCount(ctx, actors.keeper, await pollOf(w, pollId), await findVotes(ctx, pollId), slotCeil(env.builder, votingEnd));
    expect(txs).toHaveLength(2);
    const lower = Number((txs[0]!.validity as { invalidBefore?: number | bigint } | undefined)?.invalidBefore);
    expect(env.builder.timeAt(lower)).toBeGreaterThanOrEqual(votingEnd);
    expect(env.builder.timeAt(lower) - votingEnd).toBeLessThan(1_000);
    await env.sendTogether(txs, tallyEnd, "close-and-count");
    poll = await pollOf(w, pollId);
    expect(poll.datum.status.kind).toBe("Tally");
    expect(await findVotes(ctx, pollId)).toHaveLength(0);
    return { id, pollId, disputeTx, tallyEnd };
  }
  await env.send(await endVoting(ctx, actors.keeper, await pollOf(w, pollId)), "end-voting");

  poll = await pollOf(w, pollId);
  await env.send(await tally(ctx, actors.keeper, poll, await findVotes(ctx, pollId)), "tally");
  return { id, pollId, disputeTx, tallyEnd };
}

/**
 * One real dispute from Ask to the court's verdict. Ask, a
 * wrong Answer, Dispute (our spend, the court's stake spend and the poll
 * mint in one transaction), AcceptDraft, a vote from a second position,
 * EndVotingStage, TallyVotes, then EndProposal + the effect +
 * FinaliseByCourt in one transaction.
 */
export async function disputeToVerdict(w: World, chosen: Verdict, size: Size = "normal", together = false) {
  const ctx = ctxOf(w);
  const { actors, env } = w;
  const { id, pollId, disputeTx, tallyEnd } = await courtUntilTallied(w, chosen, size, undefined, together);

  await env.waitUntil(tallyEnd);
  const { built: finaliseTx, verdict } = await finaliseByCourt(ctx, actors.keeper, id);
  expect(verdict).toBe(chosen);
  const winner = chosen === "yes" ? actors.answerer : actors.judge;
  const winnerAddress = await payerAddress(ctx, winner);
  const winnerBefore = await lovelaceAt(env, winnerAddress);
  await env.send(finaliseTx, "finalise-by-court");

  if (size === "max") {
    inLimits("max-size dispute", disputeTx);
    inLimits("max-size finalise by court", finaliseTx);
  }

  await expectFinal(w, id, chosen, "court");
  expect(paidTo(finaliseTx, winnerAddress)).toBeGreaterThanOrEqual(2n * BOND + REWARD - fee);
  expect(paidTo(finaliseTx, w.protocol.feeAddress)).toBe(fee);
  expect((await lovelaceAt(env, winnerAddress)) - winnerBefore).toBe(2n * BOND + REWARD - fee);
  expect(await createdAt(env, finaliseTx.txHash, w.protocol.feeAddress)).toBe(fee);
  return { id, pollId, disputeTx, finaliseTx };
}

/** The court never reaches a verdict; the question ends void and both bonds go to the sink. */
export async function noVerdict(w: World, how: "no votes" | "draft rejected" | "poll closed alone") {
  const ctx = ctxOf(w);
  const { actors, env } = w;
  const { id, pollId, disputeTx } = await openDispute(w, "normal", [100n]);
  let poll = await pollOf(w, pollId);

  if (how === "no votes" || how === "poll closed alone") {
    await env.send(await acceptDraft(ctx, actors.keeper, poll), "accept-draft");
    await env.waitUntil(phases(poll.datum).votingEnd);
    await env.send(await endVoting(ctx, actors.keeper, await pollOf(w, pollId)), "end-voting");
    await env.waitUntil(phases(poll.datum).tallyEnd);
    if (how === "poll closed alone") {
      // anyone closes the finished poll with no winner and no question beside it
      const lone = await pollOf(w, pollId);
      await env.send(
        await build(
          ctx,
          endProposalParts({
            script: ctx.scripts.proposal,
            proposalUtxo: lone.utxo,
            datum: lone.datum,
            validFrom: await chainNow(env.fetcher),
          }),
          actors.keeper,
        ),
        "close-poll",
      );
      console.log("orphan: poll closed alone");
      expect(await findPoll(ctx, pollId)).toBeUndefined();
      // too early: the question must wait out the court's time and a grace period
      const q = await requireQuestion(ctx, id);
      if (q.datum.state.kind !== "disputed") throw new Error("not disputed");
      await failsWith("expire with the poll gone, too early", "the question expires after", expire(ctx, actors.keeper, id));
      console.log(`orphan: waiting until ${overdueAfter(q.datum.state.at, q.datum.terms)}, now ${await chainNow(env.fetcher)}`);
      await env.waitUntil(overdueAfter(q.datum.state.at, q.datum.terms));
      console.log("orphan: overdue reached");
    }
  } else {
    // nobody accepts the draft: once it has run out, anyone can reject it
    await env.waitUntil(phases(poll.datum).draftEnd);
  }

  // a poll without a winner can not settle by verdict
  if (how !== "poll closed alone") {
    await expect(finaliseByCourt(ctx, actors.keeper, id)).rejects.toThrow("the poll has no winner");
  }

  const built = await expire(ctx, actors.keeper, id);
  const requester = await payerAddress(ctx, actors.requester);
  const [sinkBefore, requesterBefore] = [await lovelaceAt(env, w.protocol.sinkAddress), await lovelaceAt(env, requester)];
  await env.send(built, "expire");
  await expectFinal(w, id, "void", "expired");
  expect(paidTo(built, w.protocol.sinkAddress)).toBe(2n * BOND);
  expect((await lovelaceAt(env, w.protocol.sinkAddress)) - sinkBefore).toBe(2n * BOND);
  expect((await lovelaceAt(env, requester)) - requesterBefore).toBe(REWARD);
  expect(await findPoll(ctx, pollId)).toBeUndefined();
  void disputeTx;
}

/**
 * Settings change, then close, after a question was asked. The question
 * keeps its terms and settles.
 */
export async function settingsChange(w: World, deployer: import("@meshsdk/core").MeshWallet) {
  const ctx = ctxOf(w);
  const { actors, env } = w;
  const first = await askNow(w);

  // new terms for new questions: a bigger bond
  const current = (await fetchSettings(ctx)).state.terms;
  const bigger = { ...current, bond: current.bond + 2_000_000n };
  const { built: proposal, applyAfter } = await proposeTerms(ctx, deployer, bigger, { ttlMs: 8_000 });
  await env.send(proposal, "propose-terms");
  await env.waitUntil(applyAfter);
  await env.send(await applyTerms(ctx, deployer), "apply-terms");
  expect((await fetchSettings(ctx)).state.terms.bond).toBe(bigger.bond);
  const second = await askNow(w);

  // a change that is waiting is reported by ask; one that names other effects is refused once applied
  const wrong = { ...bigger, effectYes: "ff".repeat(28) };
  const { built: wrongProposal, applyAfter: wrongAfter } = await proposeTerms(ctx, deployer, wrong, { ttlMs: 8_000 });
  await env.send(wrongProposal, "propose-wrong-effect");
  const now = await chainNow(env.fetcher);
  const sample = {
    text: "Did the test run?",
    source: "the test log",
    eventTime: slotStart(env.builder, now - 5_000),
    cancelBy: slotStart(env.builder, now - 5_000),
    voidRule: "void if the log is missing",
    requester: await payerAddress(ctx, actors.requester),
    reward: REWARD,
    answerBy: slotStart(env.builder, now + 3_600_000),
  };
  const waiting = await ask(ctx, actors.requester, sample);
  expect(waiting.pending).toEqual({ terms: wrong, applyAfter: wrongAfter });
  await env.waitUntil(wrongAfter);
  await env.send(await applyTerms(ctx, deployer), "apply-wrong-effect");
  await expect(ask(ctx, actors.requester, sample)).rejects.toThrow("derived effect");
  const { built: repair, applyAfter: repairAfter } = await proposeTerms(ctx, deployer, bigger, { ttlMs: 8_000 });
  await env.send(repair, "propose-repair");
  await env.waitUntil(repairAfter);
  await env.send(await applyTerms(ctx, deployer), "apply-repair");

  // then Settings are closed for good
  await env.send(await closeSettings(ctx, deployer), "close-settings");
  await expect(askNow(w)).rejects.toThrow("Settings UTxO not found");

  // both questions settle under the terms they were asked with
  const at1 = await answerAs(w, first, "yes");
  const at2 = await answerAs(w, second, "no");
  await env.waitUntil(Math.max(at1, at2) + ANSWER_WINDOW);
  const done1 = await finaliseUnchallenged(ctx, actors.keeper, first);
  await env.send(done1, "finalise-first");
  const done2 = await finaliseUnchallenged(ctx, actors.keeper, second);
  await env.send(done2, "finalise-second");
  const answerer = await payerAddress(ctx, actors.answerer);
  expect(paidTo(done1, answerer)).toBe(current.bond + REWARD - fee);
  expect(paidTo(done2, answerer)).toBe(bigger.bond + REWARD - fee);
  await expectFinal(w, first, "yes", "unchallenged");
  await expectFinal(w, second, "no", "unchallenged");
}

/**
 * Ways to end a court poll without settling its question, none of which
 * work: a poll anyone made that lists our effects, and a copy of a question
 * that holds no question token.
 */
export async function attacks(w: World) {
  const ctx = ctxOf(w);
  const { actors, env } = w;
  const { scripts } = ctx;

  // a real dispute that is voted on and tallied, then left at the end of its tally
  const { id, pollId, held } = await openDispute(w, "normal", [100n, 200n, 100n, 200n]);
  await env.send(await acceptDraft(ctx, actors.keeper, await pollOf(w, pollId)), "accept-draft");

  // a rogue poll that lists our three effects; nobody asked a question
  const q = await requireQuestion(ctx, id);
  const rogue = await (async () => {
    const t = await chainNow(env.fetcher);
    const startTime = slotStart(env.builder, t + 8_000);
    const { createProposalParts } = await import("@contracts-library/meshjs");
    const { findCourtSettings } = await import("../src/dao.js");
    const { build } = await import("../src/context.js");
    const position = held[2]!;
    const rogueId = (await import("@contracts-library/meshjs")).nftNameFromRef({
      txHash: position.utxo.input.txHash,
      outputIndex: position.utxo.input.outputIndex,
    });
    const built = await build(
      ctx,
      createProposalParts({
        proposalScript: scripts.proposal,
        stakeScript: scripts.stake,
        stakeUtxo: position.utxo,
        stakeDatum: {
          ...position.datum,
          locks: [{ proposalId: rogueId, unlockTime: startTime + COURT.timings.draftLength, stake: position.stake }],
        },
        settingsUtxo: await findCourtSettings(ctx),
        proposalDatum: {
          thresholds: COURT.thresholds,
          timingConfig: COURT.timings,
          startTime,
          status: { kind: "Draft", cosigningStake: position.stake },
          results: [q.datum.terms.effectYes, q.datum.terms.effectNo, q.datum.terms.effectVoid],
        },
        validFrom: t,
        validUntil: startTime,
        networkId: ctx.networkId,
      }),
      actors.judge,
    );
    await env.send(built, "rogue-poll");
    return rogueId;
  })();
  await env.send(await acceptDraft(ctx, actors.keeper, await pollOf(w, rogue)), "accept-rogue");

  // both polls get a vote for Yes
  const mine = await findPositions(ctx, keyHashOf(await payerAddress(ctx, actors.judge)));
  const voter = (index: number) =>
    mine.find((p) => p.utxo.input.txHash === held[index]!.utxo.input.txHash)!;
  await env.send((await vote(ctx, actors.judge, await pollOf(w, pollId), voter(1), OPTION_OF.yes)).built, "vote");
  await env.send((await vote(ctx, actors.judge, await pollOf(w, rogue), voter(3), OPTION_OF.yes)).built, "vote-rogue");

  // each poll is tallied inside its own window, the real one first
  for (const pid of [pollId, rogue]) {
    const ends = phases((await pollOf(w, pid)).datum);
    await env.waitUntil(ends.votingEnd);
    await env.send(await endVoting(ctx, actors.keeper, await pollOf(w, pid)), "end-voting");
    await env.send(await tally(ctx, actors.keeper, await pollOf(w, pid), await findVotes(ctx, pid)), "tally");
  }
  await env.waitUntil(phases((await pollOf(w, rogue)).datum).tallyEnd);

  // 1. the rogue poll can not end with our Yes effect: no question is settled with it
  const rogueLive = await pollOf(w, rogue);
  await failsWith(
    "rogue poll with our effect", /script evaluation failed: Reward\[0\] failed/,
    build(ctx, endProposalParts({
      script: scripts.proposal,
      proposalUtxo: rogueLive.utxo,
      datum: rogueLive.datum,
      validFrom: await chainNow(env.fetcher),
      winnerEffect: { script: scripts.effects.yes },
    }), actors.keeper),
  );

  // 2. it can not borrow the real question either: that question belongs to the other poll
  const live = await requireQuestion(ctx, id);
  const settle = async (poll: Poll) =>
    build(ctx, [
      spend.plutus({
        utxo: live.utxo,
        script: scripts.answer,
        redeemer: { data: actionToData({ kind: "finaliseByCourt" }) },
      }),
      output({
        address: answerAddress(ctx),
        value: [
          { unit: "lovelace", quantity: live.datum.terms.recordAda.toString() },
          { unit: questionUnit(ctx, id), quantity: "1" },
        ],
        datum: {
          type: "inline",
          data: datumToData({
            ...live.datum,
            state: {
              kind: "final",
              answer: "yes",
              evidenceUrl: (live.datum.state as Extract<State, { kind: "disputed" }>).evidenceUrl,
              how: "court",
            },
          }),
        },
      }),
      endProposalParts({
        script: scripts.proposal,
        proposalUtxo: poll.utxo,
        datum: poll.datum,
        validFrom: await chainNow(env.fetcher),
        winnerEffect: { script: scripts.effects.yes },
      }),
    ], actors.keeper);
  await failsWith("rogue poll with the real question", /script evaluation failed: Spend\[\d\] failed/, settle(await pollOf(w, rogue)));

  // 3. a copy of the question with no question token can not end the real poll
  const fake = await fakeQuestion(w, live);
  const realPoll = await pollOf(w, pollId);
  await failsWith(
    "copy of the question", /script evaluation failed: Spend\[\d\] failed/,
    build(ctx, [
      spend.plutus({
        utxo: fake,
        script: scripts.answer,
        redeemer: { data: actionToData({ kind: "finaliseByCourt" }) },
      }),
      endProposalParts({
        script: scripts.proposal,
        proposalUtxo: realPoll.utxo,
        datum: realPoll.datum,
        validFrom: await chainNow(env.fetcher),
        winnerEffect: { script: scripts.effects.yes },
      }),
      guard.pubKey({ keyHash: keyHashOf(await payerAddress(ctx, actors.keeper)) }),
    ], actors.keeper),
  );

  // the real settlement still works
  const done = await finaliseByCourt(ctx, actors.keeper, id);
  await env.send(done.built, "finalise-by-court");
  await expectFinal(w, id, "yes", "court");
}

import { build } from "../src/context.js";
import type { QuestionUtxo } from "../src/questions.js";
import { mConStr0, type MeshWallet, type UTxO } from "@meshsdk/core";

/** Pay a copy of a question's datum, with no token, to the answer address. */
async function fakeQuestion(w: World, q: QuestionUtxo): Promise<UTxO> {
  const ctx = ctxOf(w);
  const built = await build(
    ctx,
    output({
      address: answerAddress(ctx),
      value: { lovelace: 10_000_000n },
      datum: { type: "inline", data: datumToData(q.datum) },
    }),
    w.actors.keeper,
  );
  await w.env.send(built, "fake-question");
  const utxos = await w.env.fetcher.fetchAddressUTxOs(answerAddress(ctx));
  const fake = utxos.find((u) => u.input.txHash === built.txHash && u.output.amount.length === 1);
  if (!fake) throw new Error("the fake question is missing");
  return fake;
}

/**
 * Nobody can change the court's settings. Their one authority is the gate,
 * which approved the launch and nothing since.
 */
export async function courtSettingsAreFixed(w: World) {
  const ctx = ctxOf(w);
  const { scripts } = ctx;
  const { proposeParts, applyParts, closeParts } = await import("@contracts-library/meshjs");
  const { findCourtSettings } = await import("../src/dao.js");
  const { courtSettingsValue } = await import("../src/scripts.js");
  const utxo = await findCourtSettings(ctx);
  const current = courtSettingsValue(ctx.params, scripts);
  await failsWith(
    "change the court settings", /script evaluation failed: Spend\[\d\] failed/,
    build(
      ctx,
      proposeParts({
        script: scripts.courtSettings,
        settingsUtxo: utxo,
        datum: { current, next: null, nextApply: null },
        newValue: current,
        validFrom: await chainNow(w.env.fetcher),
        proposeAuth: { kind: "script", hash: scripts.gate.hash },
        authorizer: { scriptCbor: scripts.gate.code, scriptHash: scripts.gate.hash },
        applyDelay: 0,
      }),
      w.actors.keeper,
    ),
  );

  // nor apply a change: the datum has none waiting, and the gate approves nothing now
  await failsWith(
    "apply a change to the court settings",
    /script evaluation failed: Spend\[\d\] failed/,
    build(
      ctx,
      applyParts({
        script: scripts.courtSettings,
        settingsUtxo: utxo,
        datum: { current, next: current, nextApply: 0 },
        validFrom: await chainNow(w.env.fetcher),
        applyAuth: { kind: "script", hash: scripts.gate.hash },
        authorizer: { scriptCbor: scripts.gate.code, scriptHash: scripts.gate.hash },
      }),
      w.actors.keeper,
    ),
  );

  // nor close them
  await failsWith(
    "close the court settings",
    /script evaluation failed: (Spend|Reward)\[\d\] failed/,
    build(
      ctx,
      closeParts({
        script: scripts.courtSettings,
        settingsUtxo: utxo,
        applyAuth: { kind: "script", hash: scripts.gate.hash },
        authorizer: { scriptCbor: scripts.gate.code, scriptHash: scripts.gate.hash },
      }),
      w.actors.keeper,
    ),
  );

  // what is on chain is what the parameters say: read it back, and see a lie caught
  const { verifyDeployment } = await import("../src/deploy.js");
  await verifyDeployment(ctx.params, w.env.fetcher, ctx.networkId);
  await expect(
    verifyDeployment(
      { ...ctx.params, courtThresholds: { ...ctx.params.courtThresholds, execute: 1n } },
      w.env.fetcher,
      ctx.networkId,
    ),
  ).rejects.toThrow(/thresholds differ/);

  // and the gate, asked on its own, approves nothing
  const { withdrawal } = await import("@meshsdk/core");
  await failsWith(
    "ask the gate to approve", /script evaluation failed: Reward\[0\] failed/,
    build(
      ctx,
      withdrawal.plutus({
        script: { code: scripts.gate.code, version: "V3" },
        redeemer: { data: "" },
        amount: 0n,
      }),
      w.actors.keeper,
    ),
  );
}

// ---------------------------------------------------------------- the bets

/** The bet script of a world: the answer script's, with the protocol's fee address. */
export const marketOf = (w: World): BetMarket =>
  betMarket(ctxOf(w), { feeBps: 200, feeAddress: w.protocol.feeAddress });

/** A stake that is within the cap (half the bond) and above the minimum. */
const STAKE = 2_400_000n;

async function betCreatedBy(w: World, market: BetMarket, txHash: string): Promise<BetUtxo> {
  const found = (await findBets(ctxOf(w), market)).find((b) => b.utxo.input.txHash === txHash);
  if (found === undefined) throw new Error("the bet is not on chain");
  return found;
}

/**
 * The requester offers a bet on `id` taking `side`; the keeper takes it. An
 * offer made on the side is cancelled by its maker. Returns the matched bet.
 */
async function matchedBet(w: World, id: string, side: "yes" | "no"): Promise<BetUtxo> {
  const ctx = ctxOf(w);
  const market = marketOf(w);
  const { actors, env } = w;
  const takerBy = (await chainNow(env.fetcher)) + 3_600_000;

  // an offer the maker changes their mind about
  const spare = await offer(ctx, market, actors.requester, { questionId: id, side, stake: STAKE, takerBy });
  await env.send(spare, "bet-offer-spare");
  const cancel = await cancelBet(ctx, market, actors.requester, await betCreatedBy(w, market, spare.txHash));
  await env.send(cancel, "bet-cancel");
  expect((await findBets(ctx, market)).some((b) => b.utxo.input.txHash === spare.txHash)).toBe(false);
  expect(paidTo(cancel, await payerAddress(ctx, actors.requester))).toBeGreaterThanOrEqual(STAKE);

  const offered = await offer(ctx, market, actors.requester, { questionId: id, side, stake: STAKE, takerBy });
  await env.send(offered, "bet-offer");
  const { built, matched } = await take(ctx, market, actors.keeper, await betCreatedBy(w, market, offered.txHash));
  await env.send(built, "bet-take");
  const bet = await betCreatedBy(w, market, built.txHash);
  expect(bet.datum).toEqual(matched);
  expect(BigInt(bet.utxo.output.amount[0]!.quantity)).toBe(2n * STAKE);
  return bet;
}

/** Settle the bet and check where its money went. */
async function settleAndCheck(w: World, bet: BetUtxo, verdict: Verdict) {
  const ctx = ctxOf(w);
  const market = marketOf(w);
  if (bet.datum.kind !== "matched") throw new Error("not matched");
  const { built, verdict: seen } = await settle(ctx, market, w.actors.answerer, bet);
  expect(seen).toBe(verdict);
  const dues = betDues(bet.datum, verdict, market);
  const payer = await payerAddress(ctx, w.actors.answerer);
  const before = await Promise.all(dues.map((due) => lovelaceAt(w.env, due.address)));
  await w.env.send(built, "bet-settle");
  for (const [i, due] of dues.entries()) {
    expect(paidTo(built, due.address)).toBeGreaterThanOrEqual(due.lovelace);
    // whoever did not pay for the transaction gains exactly what the chain now holds for them
    if (due.address !== payer) expect((await lovelaceAt(w.env, due.address)) - before[i]!).toBeGreaterThanOrEqual(due.lovelace);
  }
  expect((await findBets(ctx, market)).some((b) => b.utxo.input.txHash === bet.utxo.input.txHash && b.utxo.input.outputIndex === bet.utxo.input.outputIndex)).toBe(false);
  return built;
}

/**
 * A bet is offered and taken while the question is open, then paid from
 * the question's settled record. The record is `how`: an unchallenged answer,
 * or a court's verdict (a side wins, or void refunds both).
 */
export async function betSettles(w: World, how: "unchallenged" | "court no" | "court void") {
  const ctx = ctxOf(w);
  const { actors, env } = w;
  const maker = await payerAddress(ctx, actors.requester);
  const taker = await payerAddress(ctx, actors.keeper);

  if (how === "unchallenged") {
    const id = await askBettable(w);
    const bet = await matchedBet(w, id, "yes");
    await afterEvent(w, id);
    const at = await answerAs(w, id, "yes");
    await env.waitUntil(at + ANSWER_WINDOW);
    await env.send(await finaliseUnchallenged(ctx, actors.keeper, id), "finalise-unchallenged");
    const built = await settleAndCheck(w, bet, "yes");
    expect(paidTo(built, maker)).toBe(2n * STAKE);
    return;
  }

  const chosen = how === "court no" ? "no" : "void";
  // the bet is matched while the question is still open; the dispute comes after the event
  const asked = await askBettable(w);
  const bet = await matchedBet(w, asked, "yes");
  await afterEvent(w, asked);
  const { id, tallyEnd } = await courtUntilTallied(w, chosen, "normal", asked);
  await env.waitUntil(tallyEnd);
  const { built: finaliseTx } = await finaliseByCourt(ctx, actors.keeper, id);
  await env.send(finaliseTx, "finalise-by-court");
  const built = await settleAndCheck(w, bet, chosen);
  if (chosen === "no") {
    expect(paidTo(built, taker)).toBe(2n * STAKE);
    expect(paidTo(built, maker)).toBeLessThan(STAKE);
  } else {
    // void: each side gets its own stake back in full, and no fee
    expect(paidTo(built, maker)).toBe(STAKE);
    expect(paidTo(built, taker)).toBe(STAKE);
    expect(paidTo(built, w.protocol.feeAddress)).toBe(0n);
  }
}

/**
 * The authority credential of a result passes only in a transaction that
 * references the question settled with that very result.
 */
export async function authorityVouches(w: World) {
  const ctx = ctxOf(w);
  const { actors, env } = w;
  const id = await askNow(w);
  await env.send(await registerAuthority(ctx, actors.keeper, id), "register-authority");
  expect(Object.keys(authorityScripts(ctx, id))).toHaveLength(3);

  // nothing is settled yet: no result is vouched for
  const at = await answerAs(w, id, "yes");
  for (const v of ["yes", "no", "void"] as const) {
    await failsWith(`vouch ${v} before the record`, /script evaluation failed: Reward\[0\] failed/, vouch(ctx, actors.keeper, id, v));
  }

  await env.waitUntil(at + ANSWER_WINDOW);
  await env.send(await finaliseUnchallenged(ctx, actors.keeper, id), "finalise-unchallenged");

  // only the credential of the settled result passes
  await env.send(await vouch(ctx, actors.keeper, id, "yes"), "vouch-yes");
  await failsWith("vouch no after yes", /script evaluation failed: Reward\[0\] failed/, vouch(ctx, actors.keeper, id, "no"));
  await failsWith("vouch void after yes", /script evaluation failed: Reward\[0\] failed/, vouch(ctx, actors.keeper, id, "void"));
}

/**
 * The court token: its supply is made once and capped, and a wallet claims a
 * fixed amount from the pool, once.
 */
export async function courtTokenIsCapped(w: World) {
  const { env, protocol } = w;
  const token = ctxOf(w).params.courtToken;
  const unit = token.policyId + token.name;

  // a claim reaches the wallet, once
  const claimer = await env.newWallet(2_000_000n);
  const address = await claimer.getChangeAddress();
  await poolLine(async () => {
    await env.send(await claimCourtStake(env.builder, env.fetcher, protocol.deployer, address, token), "claim");
  });
  const held = (await env.fetcher.fetchAddressUTxOs(address, unit)).reduce((n, u) => n + quantityOf(u, unit), 0n);
  expect(held).toBe(CLAIM_AMOUNT);
  await failsWith("claim twice", "already claimed", claimCourtStake(env.builder, env.fetcher, protocol.deployer, address, token));
  const other = await env.newWallet(2_000_000n);
  await failsWith(
    "claim more than the share",
    "a claim is at most",
    claimCourtStake(env.builder, env.fetcher, protocol.deployer, await other.getChangeAddress(), token, CLAIM_AMOUNT + 1n),
  );

  // the policy makes its cap once. A fresh seed shows the baseline works...
  const mintWith = async (wallet: MeshWallet, amount: bigint) => {
    const seedUtxo = (await env.builder.readPayer(wallet)).utxos[0]!;
    const seed = { txHash: seedUtxo.txHash, outputIndex: seedUtxo.outputIndex };
    return env.builder.build(
      [
        spend.pubKey({ utxo: seedUtxo }),
        mint.plutus({
          script: courtTokenScript(seed, COURT_TOKEN_CAP),
          redeemer: { data: mConStr0([]) },
          assets: { [COURT_TOKEN_NAME]: amount },
        }),
      ],
      { payer: wallet },
    );
  };
  await mintWith(await env.newWallet(5_000_000n, 5_000_000n), COURT_TOKEN_CAP);
  // ...and one change breaks it: more than the cap, or less
  await failsWith("mint over the cap", /script evaluation failed/, mintWith(await env.newWallet(5_000_000n, 5_000_000n), COURT_TOKEN_CAP + 1n));
  await failsWith("mint under the cap", /script evaluation failed/, mintWith(await env.newWallet(5_000_000n, 5_000_000n), COURT_TOKEN_CAP - 1n));

  // the real pool's seed is spent: minting under its policy again, without the seed, is refused
  await failsWith(
    "mint the real policy again",
    /script evaluation failed: Mint\[0\]/,
    env.builder.build(
      [
        mint.plutus({
          script: courtTokenScript(protocol.courtTokenSeed, COURT_TOKEN_CAP),
          redeemer: { data: mConStr0([]) },
          assets: { [COURT_TOKEN_NAME]: COURT_TOKEN_CAP },
        }),
      ],
      { payer: await env.newWallet(5_000_000n, 5_000_000n) },
    ),
  );
}

/**
 * A deployment that stopped part way can be run again: what is done is skipped,
 * and what is missing is done. A finished one has nothing left to do.
 */
export async function deployResumes(w: World) {
  const { protocol } = w;
  const done = protocol.deployment;
  const again = await protocol.deployAgain(done);
  expect(again.sent).toEqual([]);
  expect(again.deployment.refs).toEqual(done.refs);
  expect(again.deployment.steps).toEqual(done.steps);

  // with nothing recorded, the chain alone shows what is done
  const blind = await protocol.deployAgain(undefined);
  // (the simulated chain can not report stake accounts, so the registrations are repeated there)
  expect(blind.sent).not.toContain("launch-court-settings");
  expect(blind.sent).not.toContain("launch-settings");
  expect(blind.sent).toEqual(expect.arrayContaining(["reference-scripts-1", "reference-scripts-2", "reference-scripts-3"]));
  // a lost reference copy is made again
  const lost = { ...done, refs: { ...done.refs, [Object.keys(done.refs)[0]!]: { txHash: "ab".repeat(32), outputIndex: 0 } } };
  const mended = await protocol.deployAgain(lost);
  expect(mended.sent).toHaveLength(1);
}
