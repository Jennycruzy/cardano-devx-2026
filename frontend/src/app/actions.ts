import { output, type BuiltTx } from "@meshsdk/core";
import { answer, ask, cancelAsk, finaliseUnchallenged, findQuestion, keyHashOf, requireQuestion, type QuestionUtxo } from "@off/questions";
import { cancelBet, offer, settle, take, timeoutBet, type BetUtxo, type Side } from "@off/bet";
import { dispute, expire, finaliseByCourt } from "@off/court";
import {
  acceptDraft, closeAndCount, createStakePosition, endVoting, findCourtSettings, findPoll, findPositions, findVotes, phases,
  tallyChained, vote, winnerOf, type Poll,
} from "@off/dao";
import { decodeCourtSettings } from "@off/dao-data";
import type { Question, Verdict } from "@off/data";
import { OPTION_OF } from "@off/court";
import { slotCeil } from "@off/context";

import { findSpend } from "../chain/payout";
import { FAUCET_URL } from "../config";
import { phaseOf } from "../lib/phase";
import { isFree, pickFor, pickForVote, positionsToLock } from "../lib/positions";
import type { Protocol } from "../chain/protocol";
import { confirm, explain } from "../chain/tx";
import { voteKey } from "../chain/court";
import type { Signer } from "./state";

// One function per button. Each builds with the off-chain package and hands the
// transaction to `run`, which asks for the signature and waits for the chain.

export type Run = (label: string, build: () => Promise<BuiltTx | BuiltTx[]>, by?: number) => Promise<string>;
type Env = { p: Protocol; signer: Signer; run: Run };

/**
 * The chain's own time, from its latest block. Every step the page builds starts from this, never
 * from the local clock: a node checks a transaction against the slot after its tip, so a local
 * clock that runs ahead makes the transaction valid only from a slot the node has not reached,
 * and it is refused. The block time can only be behind, which is always safe.
 */
const chainClock = async (p: Protocol) => Number((await p.provider.get("blocks/latest")).time) * 1000;

const need = <T,>(v: T | null | undefined, msg: string): T => {
  if (v === null || v === undefined) throw new Error(msg);
  return v;
};

export function requireMarket(p: Protocol) {
  return need(p.market, "The bet script is not set in this deployment yet.");
}

export async function askQuestion({ p, signer, run }: Env, question: Omit<Question, "requester">): Promise<{ hash: string; id: string }> {
  let id = "";
  const hash = await run("Ask question", async () => {
    const r = await ask(p.ctx, signer.payer, { ...question, requester: signer.address });
    id = r.id;
    return r.built;
  });
  return { hash, id };
}

export const cancelQuestion = ({ p, signer, run }: Env, id: string) =>
  run("Take question back", async () => cancelAsk(p.ctx, signer.payer, id, await chainClock(p)));

export const placeBet = ({ p, signer, run }: Env, input: { questionId: string; side: Side; stake: bigint; takerBy: number }) =>
  run(`Bet ${input.side.toUpperCase()}`, () => offer(p.ctx, requireMarket(p), signer.payer, input));

export const takeBet = ({ p, signer, run }: Env, bet: BetUtxo) =>
  run("Take offer", async () => (await take(p.ctx, requireMarket(p), signer.payer, bet, { now: await chainClock(p) })).built);

export type Settled = { hash: string; received: bigint; byOthers: boolean };

/**
 * Pay a matched bet. Anyone may settle it and the keeper does, so the bet can be gone by the time
 * this runs, or a send can lose the race. Either way the bet is read back and the payout shown.
 */
export async function settleBet({ p, signer, run }: Env, bet: BetUtxo): Promise<Settled> {
  const market = requireMarket(p);
  const gone = async () => {
    const live = await p.ctx.fetcher.fetchAddressUTxOs(market.address);
    return !live.some((u) => u.input.txHash === bet.utxo.input.txHash && u.input.outputIndex === bet.utxo.input.outputIndex);
  };
  const paid = async (byOthers: boolean): Promise<Settled> => {
    for (let i = 0; i < 6; i++) {
      const spend = await findSpend(market.address, bet.utxo.input, signer.address);
      if (spend) return { hash: spend.hash, received: spend.received, byOthers };
      await new Promise((r) => setTimeout(r, 4000));
    }
    throw new Error("The bet was paid out, but its transaction is not in the index yet. Look again in a minute.");
  };
  if (await gone()) return paid(true);
  try {
    const hash = await run("Settle bet", async () => (await settle(p.ctx, market, signer.payer, bet)).built);
    return { hash, received: (await findSpend(market.address, bet.utxo.input, signer.address))?.received ?? 0n, byOthers: false };
  } catch (e) {
    if (await gone()) return paid(true);
    throw e;
  }
}

export const refundBet = ({ p, signer, run }: Env, bet: BetUtxo) =>
  run("Refund bet", () => timeoutBet(p.ctx, requireMarket(p), signer.payer, bet));

export const cancelOffer = ({ p, signer, run }: Env, bet: BetUtxo) =>
  run("Cancel offer", () => cancelBet(p.ctx, requireMarket(p), signer.payer, bet));

export const answerQuestion = ({ p, signer, run }: Env, id: string, verdict: Verdict, evidenceUrl: string) =>
  run(`Answer ${verdict.toUpperCase()}`, async () => (await answer(p.ctx, signer.payer, id, { answer: verdict, evidenceUrl }, await chainClock(p))).built);

// ------------------------------------------------------------------ court

export async function courtThresholds(p: Protocol) {
  const settings = await findCourtSettings(p.ctx);
  return decodeCourtSettings(settings.output.plutusData!).thresholds;
}

/**
 * Lock the claimed court tokens into the stake positions the wallet lacks: one
 * to challenge with, one to vote with. The library makes one position per
 * transaction, and each is seeded from a plain-ADA output, so the wallet first
 * sets apart one such output per position; all of it is built at once, signed
 * together and sent as one chain, from one press.
 */
export async function lockCourtStake({ p, signer, run }: Env): Promise<void> {
  const have = await findPositions(p.ctx, signer.keyHash);
  const amounts = positionsToLock(have, await courtThresholds(p));
  if (amounts.length === 0) return;
  await run("Lock court stake", async () => {
    const prepare = await p.ctx.builder.build(
      amounts.map(() => output({ label: "seed", address: signer.address, value: { lovelace: SEED_LOVELACE } })),
      { payer: signer.payer },
    );
    const seeds = prepare.outputs.filter((o) => o.label === "seed").map((o) => ({ txHash: o.txHash, outputIndex: o.outputIndex }));
    const chain: BuiltTx[] = [prepare];
    for (const [i, amount] of amounts.entries()) {
      // each position takes its own seed and leaves the later ones alone
      const { built } = await createStakePosition(p.ctx, signer.payer, amount, chain, seeds.slice(i + 1));
      chain.push(built);
    }
    return chain;
  });
}

/** ADA set apart to seed each stake position; it ends up in the position and comes back when it closes. */
const SEED_LOVELACE = 10_000_000n;

/** Challenge an answer, then open the vote straight away. */
export async function challengeAnswer({ p, signer, run }: Env, id: string): Promise<void> {
  const now = await chainClock(p);
  const t = await courtThresholds(p);
  const positions = await findPositions(p.ctx, signer.keyHash);
  const position = need(
    pickFor(positions, t.create, now),
    "You need court stake to challenge. Use Get test ADA, then Lock court stake.",
  );
  need(
    pickForVote(positions, t.vote, now, position),
    "Challenging uses one court stake position and voting needs another. Lock court stake first, so you can do both.",
  );
  let pollId = "";
  const q = await requireQuestion(p.ctx, id);
  const windowEnd = q.datum.state.kind === "answered" ? q.datum.state.at + q.datum.terms.answerWindow : undefined;
  try {
    // sent again until a block takes it, or given up once the chain passes the window's end, when no block can take it
    await run("Challenge answer", async () => {
      const r = await dispute(p.ctx, signer.payer, id, position, await chainClock(p));
      pollId = r.pollId;
      return [r.built];
    }, windowEnd);
  } catch (e) {
    const still = await findQuestion(p.ctx, id).catch(() => undefined);
    if (windowEnd !== undefined && still?.datum.state.kind === "answered" && (await chainClock(p)) >= windowEnd) {
      throw new Error(explain(new Error("no block took the challenge before the window shut")));
    }
    throw e;
  }
  // the draft must be accepted before it ends: do it at once
  await waitForPoll(p, pollId);
  const poll = need(await findPoll(p.ctx, pollId), "The court poll is not visible yet. Use Open the vote in a moment.");
  // the keeper may already have opened it: nothing is left to do then
  if (poll.datum.status.kind !== "Draft") return;
  await run("Open the vote", () => acceptDraft(p.ctx, signer.payer, poll));
}

/** The poll once it has reached `kind`, read fresh from chain; undefined if it does not get there soon. */
async function waitForPoll(p: Protocol, pollId: string): Promise<void> {
  for (let i = 0; i < 40; i++) {
    if (await findPoll(p.ctx, pollId)) return;
    await new Promise((r) => setTimeout(r, 2500));
  }
}

export async function castVote({ p, signer, run }: Env, poll: Poll, verdict: Verdict): Promise<void> {
  const t = await courtThresholds(p);
  let positions = await findPositions(p.ctx, signer.keyHash);
  let position = pickForVote(positions, t.vote, await chainClock(p));
  if (position === undefined) {
    // no free position: lock the court stake the wallet holds, then vote with the new position
    await lockCourtStake({ p, signer, run }).catch(() => undefined);
    positions = await findPositions(p.ctx, signer.keyHash);
    position = pickForVote(positions, t.vote, await chainClock(p));
  }
  need(position, "You need court stake to vote. Use Get test ADA and court stake first; a position already voting elsewhere cannot vote again.");
  const chosen = position!;
  const hash = await run(`Vote ${verdict.toUpperCase()}`, async () => (await vote(p.ctx, signer.payer, poll, chosen, OPTION_OF[verdict])).built);
  // the question page links the visitor's own vote, which leaves no trace on the question itself
  try {
    localStorage.setItem(voteKey(poll.id), hash);
  } catch {
    // storage is off: the page shows the vote while it is still uncounted
  }
}

export async function hasVoted(p: Protocol, poll: Poll, keyHash: string): Promise<boolean> {
  const votes = await findVotes(p.ctx, poll.id);
  return votes.some((v) => v.datum.stakeOwner.kind === "key" && v.datum.stakeOwner.hash === keyHash);
}

/** Run whatever step is due next on a question. Anyone can. */
export async function runNextStep({ p, signer, run }: Env, q: QuestionUtxo, poll: Poll | undefined): Promise<string> {
  const phase = phaseOf(q.datum, poll, await chainClock(p));
  const id = q.id;
  switch (phase) {
    case "closable":
      return run("Pay out answer", () => finaliseUnchallenged(p.ctx, signer.payer, id));
    case "court-draft":
      return run("Open the vote", () => acceptDraft(p.ctx, signer.payer, need(poll, "The poll is not visible yet.")));
    case "court-endable": {
      const pl = need(poll, "The poll is not visible yet.");
      const { votingEnd, tallyEnd } = phases(pl.datum);
      const votes = await findVotes(p.ctx, pl.id);
      if (votes.length === 0 || (await chainClock(p)) >= tallyEnd) return run("Close the vote", async () => endVoting(p.ctx, signer.payer, pl, await chainClock(p)));
      // close and count in one go: the count is built on the closing's own output and both are sent together, so they
      // land in the same block. The closing is valid from the end of voting itself, which the chain has already passed.
      return run("Close the vote and count it", () => closeAndCount(p.ctx, signer.payer, pl, votes, slotCeil(p.ctx.builder, votingEnd)), tallyEnd);
    }
    case "court-tally": {
      const pl = need(poll, "The poll is not visible yet.");
      const votes = await findVotes(p.ctx, pl.id);
      return run("Count the votes", () => tallyChained(p.ctx, signer.payer, pl, votes), phases(pl.datum).tallyEnd);
    }
    case "court-closable": {
      if (poll !== undefined && poll.datum.status.kind === "Tally" && winnerOf(poll.datum) !== null) {
        return run("Settle by the court", async () => (await finaliseByCourt(p.ctx, signer.payer, id)).built);
      }
      return run("Close the court without a result", () => expire(p.ctx, signer.payer, id));
    }
    default:
      throw new Error("There is nothing to run on this question right now.");
  }
}

/** Times that matter on a poll, for the page's countdowns. */
export const pollTimes = (poll: Poll) => phases(poll.datum);

// ------------------------------------------------------------------ faucet

export type FaucetResult = { txHash: string; lovelace: string; court?: string };

/** Ask the faucet for test ADA (and court stake). Resolves once the funds are visible. */
export async function getTestFunds(p: Protocol, address: string): Promise<FaucetResult> {
  const res = await fetch(FAUCET_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ address }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.message ?? `The faucet answered ${res.status}.`);
  await confirm(p.provider, body.txHash);
  return body as FaucetResult;
}

export { findQuestion, requireQuestion, keyHashOf, isFree };
