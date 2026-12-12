// The keeper: finds what is ready for a permissionless step and takes it.

import { findBets, settle, settleByOf, timeoutBet, type BetUtxo } from "../../off-chain/src/bet.ts";
import { chainNow, nowOf } from "../../off-chain/src/context.ts";
import { expire, finaliseByCourt } from "../../off-chain/src/court.ts";
import { acceptDraft, endVoting, findPoll, findVotes, listPolls, phases, tally, winnerOf, type Poll } from "../../off-chain/src/dao.ts";
import { finaliseUnchallenged, listQuestions, type QuestionUtxo } from "../../off-chain/src/questions.ts";
import { errorText, isTransient, retryUntil } from "./loop.ts";
import type { Runtime } from "./runtime.ts";
import { courtAlerts, nextDueIn, pickSteps, type BetView, type PollView, type QuestionView, type Snapshot, type Step } from "./steps.ts";

const betKey = (b: BetUtxo) => `${b.utxo.input.txHash}#${b.utxo.input.outputIndex}`;

async function pollView(rt: Runtime, poll: Poll): Promise<PollView> {
  const { draftEnd, votingEnd, tallyEnd } = phases(poll.datum);
  const kind = poll.datum.status.kind;
  const status = kind === "Draft" || kind === "Voting" || kind === "Tally" ? kind : "Tally";
  const pendingVotes = status === "Tally" ? (await findVotes(rt.ctx, poll.id)).length : 0;
  return { status, draftEnd, votingEnd, tallyEnd, winner: winnerOf(poll.datum), pendingVotes };
}

function questionView(q: QuestionUtxo, poll: PollView | undefined): QuestionView {
  const { state, terms } = q.datum;
  const base = { id: q.id, answerWindow: terms.answerWindow, maxCourt: terms.maxCourt };
  switch (state.kind) {
    case "open":
      return { ...base, state: { kind: "open" } };
    case "answered":
      return { ...base, state: { kind: "answered", at: state.at } };
    case "disputed":
      return { ...base, state: { kind: "disputed", at: state.at, poll } };
    default:
      return { ...base, state: { kind: "final" } };
  }
}

/** What the chain shows now, reduced to what the step picker reads. */
export async function snapshotOf(rt: Runtime): Promise<{ snapshot: Snapshot; questions: QuestionUtxo[] }> {
  const now = await nowOf(rt.ctx);
  const questions = await listQuestions(rt.ctx);
  const polls = new Map((await listPolls(rt.ctx)).map((p) => [p.id, p] as const));
  const views: QuestionView[] = [];
  for (const q of questions) {
    let poll: PollView | undefined;
    if (q.datum.state.kind === "disputed") {
      const found = polls.get(q.datum.state.proposalId);
      poll = found && (await pollView(rt, found));
    }
    views.push(questionView(q, poll));
  }
  const bets: BetView[] = [];
  const byId = new Map(questions.map((q) => [q.id, q] as const));
  for (const bet of await findBets(rt.ctx, rt.market)) {
    if (bet.datum.kind !== "matched") continue;
    const q = byId.get(bet.datum.questionId);
    bets.push({ key: betKey(bet), questionId: bet.datum.questionId, settleBy: q ? settleByOf(q.datum) : bet.datum.settleBy });
  }
  return { snapshot: { now, questions: views, bets }, questions };
}

/** Run one step. Throws what the builder or the chain refuses. */
class GoneError extends Error {}

export async function execute(rt: Runtime, step: Step, log?: (line: string) => void): Promise<string> {
  const { ctx, market } = rt;
  const who = rt.wallets.keeper;
  const payer = who.wallet;
  switch (step.kind) {
    case "finalise-unchallenged":
      return rt.send(who, `finalise-unchallenged ${step.id}`, await finaliseUnchallenged(ctx, payer, step.id));
    case "finalise-by-court":
      return rt.send(who, `finalise-by-court ${step.id}`, (await finaliseByCourt(ctx, payer, step.id)).built);
    case "expire":
      return rt.send(who, `expire ${step.id}`, await expire(ctx, payer, step.id));
    case "accept-draft":
    case "end-voting":
    case "tally": {
      // these have to land inside a short window, so a refused try is repeated every few seconds until the window closes
      const attempt = async () => {
        const q = (await listQuestions(ctx)).find((x) => x.id === step.id);
        if (q === undefined || q.datum.state.kind !== "disputed") throw new GoneError("the question is no longer disputed");
        const poll = await findPoll(ctx, q.datum.state.proposalId);
        if (poll === undefined) throw new GoneError("the poll is gone");
        // someone else may have taken this step already; then there is nothing left to try
        const stage = poll.datum.status.kind;
        const wanted = step.kind === "accept-draft" ? "Draft" : step.kind === "end-voting" ? "Voting" : "Tally";
        if (stage !== wanted) throw new GoneError(`the poll is already in ${stage}`);
        // a node checks a transaction against the slot after its latest block, not against this machine's clock,
        // so the lower bound is the latest block's time: a bound from the clock is usually still in the node's future
        const tip = await chainNow(ctx.fetcher);
        if (step.kind === "end-voting" && tip < phases(poll.datum).votingEnd) throw new Error("no block after the end of voting yet");
        const built =
          step.kind === "accept-draft" ? await acceptDraft(ctx, payer, poll)
          : step.kind === "end-voting" ? await endVoting(ctx, payer, poll, tip)
          : await tally(ctx, payer, poll, await findVotes(ctx, poll.id));
        return rt.send(who, `${step.kind} ${step.id}`, built);
      };
      return retryUntil(attempt, step.by, { now: () => nowOf(ctx), log: (l) => log?.(`${step.kind} ${step.id}: ${l}`), fatal: (e) => e instanceof GoneError });
    }
    case "settle":
    case "timeout": {
      const bet = (await findBets(ctx, market)).find((b) => betKey(b) === step.key);
      if (bet === undefined) throw new Error("the bet is gone");
      const built = step.kind === "settle" ? (await settle(ctx, market, payer, bet)).built : await timeoutBet(ctx, market, payer, bet);
      return rt.send(who, `${step.kind} ${step.key}`, built);
    }
  }
}

/** One round of the keeper. Returns whether a struggling service was met. */
export async function keeperRound(rt: Runtime, log: (line: string) => void): Promise<{ transient: boolean; wakeInMs?: number }> {
  const { snapshot } = await snapshotOf(rt);
  const steps = pickSteps(snapshot);
  for (const line of courtAlerts(snapshot)) log(line);
  let transient = false;
  for (const step of steps) {
    try {
      await execute(rt, step, log);
    } catch (error) {
      // a step another keeper took first, or one not yet valid, is simply tried again next round
      log(`skip ${step.kind} ${"id" in step ? step.id : step.key}: ${errorText(error)}`);
      if (isTransient(error)) transient = true;
    }
  }
  const wakeInMs = nextDueIn({ ...snapshot, now: await nowOf(rt.ctx) });
  return { transient, ...(wakeInMs !== undefined && { wakeInMs }) };
}
