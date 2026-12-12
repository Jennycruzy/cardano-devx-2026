// The keeper: finds what is ready for a permissionless step and takes it.

import { findBets, settle, settleByOf, timeoutBet, type BetUtxo } from "../../off-chain/src/bet.ts";
import { chainNow, nowOf, slotCeil } from "../../off-chain/src/context.ts";
import { expire, finaliseByCourt } from "../../off-chain/src/court.ts";
import { acceptDraft, closeAndCount, endVoting, findPoll, findVotes, listPolls, phases, tallyChained, winnerOf, type Poll } from "../../off-chain/src/dao.ts";
import { waitForTx } from "../../off-chain/src/node.ts";
import { closeThenCount, countNow, forgivingDeps, type CourtDeps } from "./court.ts";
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

/** The question's poll, when the question is still disputed and its poll is in `stage`. */
async function disputedPoll(rt: Runtime, id: string, stage: "Draft" | "Voting" | "Tally"): Promise<Poll> {
  const q = (await listQuestions(rt.ctx)).find((x) => x.id === id);
  // a question missing from one answer of the API is no proof it is gone: a busy API can answer short; look again
  if (q === undefined) throw new Error("the question is not in this answer from the chain API");
  if (q.datum.state.kind !== "disputed") throw new GoneError("the question is no longer disputed");
  const poll = await findPoll(rt.ctx, q.datum.state.proposalId);
  if (poll === undefined) throw new Error("the poll is not in this answer from the chain API");
  // someone else may have taken this step already; then there is nothing left to try
  if (poll.datum.status.kind !== stage) throw new GoneError(`the poll is already in ${poll.datum.status.kind}`);
  return poll;
}

/** The chain reads the court steps watch, through the keeper's own connection. */
export function courtDeps(rt: Runtime, log: (line: string) => void): CourtDeps {
  const slot = rt.ctx.builder.slotAt(Date.now());
  const slotMs = rt.ctx.builder.timeAt(slot + 1) - rt.ctx.builder.timeAt(slot);
  return forgivingDeps(
    {
      tipTime: () => chainNow(rt.ctx.fetcher),
      seen: async (hash) => (await rt.provider.fetchUTxOs(hash)).length > 0,
    },
    slotMs,
    log,
  );
}

/** Let the API's view of the keeper's wallet catch up, so its next transaction is not built from spent outputs. */
const settled = (rt: Runtime, hash: string) => waitForTx(rt.provider, hash, rt.wallets.keeper.address, 60_000).catch(() => undefined);

const iso = (ms: number) => new Date(ms).toISOString().slice(11, 19);

/**
 * Close a court's vote and count it, or count what is left. Closing waits for
 * the first moment a node can take it, then the closing and every count are
 * sent together, built on each other's outputs, and sent again until all are
 * in a block or the count window shuts.
 */
async function courtCount(rt: Runtime, kind: "end-voting" | "tally", id: string, by: number, log: (line: string) => void): Promise<string> {
  const { ctx } = rt;
  const who = rt.wallets.keeper;
  const deps = courtDeps(rt, (l) => log(`${kind} ${id}: ${l}`));
  const sentLines = (what: string[], landed: { txHash: string; seenBy: number }[]) => {
    landed.forEach((l, i) => log(`tx ${who.name} ${what[i]} ${id} ${l.txHash}`));
  };
  if (kind === "tally") {
    // the pieces before anything is sent may be retried; once sent, the same bytes are only sent again
    const { poll, txs } = await retryUntil(
      async () => {
        const poll = await disputedPoll(rt, id, "Tally");
        const votes = await findVotes(ctx, poll.id);
        if (votes.length === 0) throw new GoneError("every vote is counted");
        return { poll, txs: await tallyChained(ctx, who.wallet, poll, votes) };
      },
      by,
      { now: () => nowOf(ctx), log: (l) => log(`tally ${id}: ${l}`), fatal: (e) => e instanceof GoneError },
    );
    const landed = await countNow(phases(poll.datum).tallyEnd, txs, deps);
    sentLines(txs.map(() => "tally"), landed);
    await settled(rt, landed.at(-1)!.txHash);
    return landed.at(-1)!.txHash;
  }
  const poll = await disputedPoll(rt, id, "Voting");
  const { votingEnd, tallyEnd } = phases(poll.datum);
  const from = slotCeil(ctx.builder, votingEnd);
  if ((await chainNow(ctx.fetcher)) >= tallyEnd) {
    // too late to count: closing still lets the question be closed without a result
    return rt.send(who, `end-voting ${id}`, await endVoting(ctx, who.wallet, poll, await chainNow(ctx.fetcher)));
  }
  log(`court ${id}: voting ends ${iso(votingEnd)}, counting ends ${iso(tallyEnd)}; closing from ${iso(from)}`);
  const { landed, votes, tipAtSend } = await closeThenCount(
    from,
    tallyEnd,
    () =>
      // nothing is sent yet, so a failed read or build is simply tried again while there is time
      retryUntil(
        async () => {
          // read again: a visitor may have closed it while the keeper waited
          const now = await disputedPoll(rt, id, "Voting");
          const votes = await findVotes(ctx, now.id);
          return { txs: await closeAndCount(ctx, who.wallet, now, votes, from), votes: votes.length };
        },
        tallyEnd,
        { now: () => chainNow(ctx.fetcher), everyMs: 2_000, log: (l) => log(`end-voting ${id}: ${l}`), fatal: (e) => e instanceof GoneError },
      ),
    deps,
  );
  log(`court ${id}: closed and counted ${votes} vote(s); sent when the latest block was ${iso(tipAtSend)}, in a block by ${iso(landed.at(-1)!.seenBy)}`);
  sentLines(["end-voting", ...landed.slice(1).map(() => "tally")], landed);
  await settled(rt, landed.at(-1)!.txHash);
  return landed.at(-1)!.txHash;
}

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
    case "accept-draft": {
      // this has to land inside a short window, so a refused try is repeated every few seconds until the window closes
      const attempt = async () => {
        const poll = await disputedPoll(rt, step.id, "Draft");
        return rt.send(who, `accept-draft ${step.id}`, await acceptDraft(ctx, payer, poll));
      };
      return retryUntil(attempt, step.by, { now: () => nowOf(ctx), log: (l) => log?.(`accept-draft ${step.id}: ${l}`), fatal: (e) => e instanceof GoneError });
    }
    case "end-voting":
    case "tally":
      return courtCount(rt, step.kind, step.id, step.by, log ?? (() => undefined));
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
