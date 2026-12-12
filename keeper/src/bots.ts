// The three bots that keep the board alive. They act only through the same
// public builders anyone else uses, from their own wallets.

import { output } from "../../off-chain/src/node.ts";
import { cancelBet, findBets, MIN_STAKE, offer, take } from "../../off-chain/src/bet.ts";
import { chainNow, nowOf, slotStart } from "../../off-chain/src/context.ts";
import { answer, ask, cancelAsk, keyHashOf, listQuestions, payerAddress, type QuestionUtxo } from "../../off-chain/src/questions.ts";
import { decodeCourtSettings } from "../../off-chain/src/dao-data.ts";
import { OPTION_OF } from "../../off-chain/src/court.ts";
import { findCourtSettings, findPositions, listPolls, phases, vote } from "../../off-chain/src/dao.ts";
import { errorText, isTransient } from "./loop.ts";
import {
  decide,
  formFor,
  isDemo,
  minuteAfter,
  parseQuestion,
  sideFor,
  wrongVerdict,
  type Kind,
} from "./questions.ts";
import { answerable, batchDue, batchTimes, cancelByFor, matchable, MINUTE, recycleAmount, replayDue } from "./schedule.ts";
import type { Runtime, Wallet } from "./runtime.ts";
import { pricesFrom, type Sources } from "./sources.ts";

type Log = (line: string) => void;

/** How long a question stays open for its answer after it is due. */
const ANSWER_WINDOW_AFTER_EVENT_MS = 20 * MINUTE;
/** Preprod's blocks come about this far apart. */
const BLOCK_TIME_MS = 20_900;

const mineOf = (questions: QuestionUtxo[], wallet: Wallet, demo: boolean) =>
  questions.filter((q) => q.datum.question.requester === wallet.address && isDemo(q.datum.question.text) === demo);

const latestEvent = (questions: QuestionUtxo[]) =>
  questions.length === 0 ? undefined : Math.max(...questions.map((q) => q.datum.question.eventTime));

/** The kinds of one batch: prices and block times in turn, thresholds set near what the sources say now. */
export async function batchKinds(now: number, times: number[], sources: Sources): Promise<Kind[] | undefined> {
  const price = (await sources.coingecko())?.value ?? (await sources.kraken())?.value;
  const tip = (await sources.koiosTip()) ?? (await sources.blockfrostTip());
  if (price === undefined || tip === undefined) return undefined;
  const nudges = [0, 0.01, -0.01];
  return times.map((eventTime, i): Kind =>
    i % 2 === 0
      ? { kind: "price", threshold: Math.round(price * (1 + nudges[(i / 2) % 3]!) * 10_000) / 10_000, eventTime }
      : { kind: "block", height: tip + Math.round((eventTime - now) / BLOCK_TIME_MS), eventTime },
  );
}

async function appear(rt: Runtime, id: string): Promise<QuestionUtxo> {
  for (let i = 0; i < 24; i++) {
    const found = (await listQuestions(rt.ctx)).find((q) => q.id === id);
    if (found) return found;
    await new Promise((r) => setTimeout(r, 5_000));
  }
  throw new Error(`question ${id} did not appear`);
}

async function askOne(rt: Runtime, who: Wallet, kind: Kind, now: number, demo: boolean, withBet: boolean): Promise<string> {
  const { ctx } = rt;
  const { text, source, voidRule, eventTime } = formFor(kind, now, demo);
  const answerBy = eventTime + ANSWER_WINDOW_AFTER_EVENT_MS;
  const { built, id } = await ask(ctx, who.wallet, {
    text,
    source,
    voidRule,
    eventTime,
    answerBy,
    cancelBy: slotStart(ctx.builder, demo ? eventTime : cancelByFor(now, eventTime)),
    requester: await payerAddress(ctx, who.wallet),
    reward: rt.config.rewardLovelace,
  });
  await rt.send(who, `ask ${id}`, built);
  if (withBet) {
    const asked = await appear(rt, id);
    const { bond, maxBetPerBondBps } = asked.datum.terms;
    const cap = (bond * BigInt(maxBetPerBondBps)) / 10_000n;
    const stakes = rt.config.betStakesLovelace;
    const pick = stakes[(Number.parseInt(id.slice(0, 4), 16) || 0) % stakes.length]!;
    const offered = await offer(ctx, rt.market, who.wallet, {
      questionId: id,
      side: sideFor(id),
      stake: pick > cap ? cap : pick,
      takerBy: eventTime - rt.ctx.timing.takeLeadMs,
    });
    await rt.send(who, `bet-offer ${id}`, offered);
  }
  return id;
}

/**
 * Keep one small offer open on every question the bot asked, until ten minutes
 * before its event, and take back the ones whose time ran out. The match bot
 * leaves these alone, so a visitor always has a bet to take.
 */
export async function standingOffers(rt: Runtime, who: Wallet, mine: QuestionUtxo[], now: number, between?: () => Promise<unknown>): Promise<void> {
  const bets = await findBets(rt.ctx, rt.market);
  for (const bet of bets) {
    const d = bet.datum;
    if (d.kind === "offer" && d.maker === who.address && d.stake === MIN_STAKE && d.takerBy <= now) {
      await rt.send(who, `bet-cancel-standing ${d.questionId}`, await cancelBet(rt.ctx, rt.market, who.wallet, bet));
    }
  }
  for (const q of mine) {
    const { eventTime } = q.datum.question;
    const closesAt = eventTime - rt.ctx.timing.takeLeadMs;
    if (q.datum.state.kind !== "open" || now + 2 * MINUTE >= closesAt || q.datum.question.cancelBy >= closesAt) continue;
    const have = bets.some((b) => b.datum.kind === "offer" && b.datum.questionId === q.id && b.datum.maker === who.address && b.datum.stake === MIN_STAKE);
    if (have) continue;
    const side = sideFor(q.id) === "yes" ? "no" : "yes";
    await rt.send(who, `bet-offer-standing ${q.id}`, await offer(rt.ctx, rt.market, who.wallet, { questionId: q.id, side, stake: MIN_STAKE, takerBy: closesAt }));
    await between?.();
  }
}

/** The question bot: a few real, checkable questions every couple of hours, each with a small bet on one side. */
export async function questionBotRound(rt: Runtime, sources: Sources, log: Log, between?: () => Promise<unknown>): Promise<{ transient: boolean }> {
  const who = rt.wallets.asker;
  if (!who) return { transient: false };
  try {
    const now = await nowOf(rt.ctx);
    const questions = await listQuestions(rt.ctx);
    const mine = mineOf(questions, who, false);
    for (const q of mine) {
      if (q.datum.state.kind === "open" && now > q.datum.question.answerBy) {
        await rt.send(who, `cancel ${q.id}`, await cancelAsk(rt.ctx, who.wallet, q.id));
      }
    }
    await standingOffers(rt, who, mine, now, between);
    if (!batchDue(now, latestEvent(mine), rt.config.plan)) return { transient: false };
    const kinds = await batchKinds(now, batchTimes(now, rt.config.plan), sources);
    if (kinds === undefined) {
      log("question bot: the sources can not be read; no questions this round");
      return { transient: true };
    }
    for (const kind of kinds) {
      await askOne(rt, who, kind, now, false, true);
      // a batch takes minutes; the other bots' work does not wait for it
      await between?.();
    }
    return { transient: false };
  } catch (error) {
    log(`question bot: ${errorText(error)}`);
    return { transient: isTransient(error) };
  }
}

/** The answer bot: answers each due question from the source it names, never a demo question. */
export async function answerBotRound(rt: Runtime, sources: Sources, log: Log, between?: () => Promise<unknown>): Promise<{ transient: boolean }> {
  const who = rt.wallets.answerer;
  if (!who) return { transient: false };
  let transient = false;
  try {
    const now = await nowOf(rt.ctx);
    for (const q of await listQuestions(rt.ctx)) {
      const { text, eventTime, answerBy } = q.datum.question;
      if (q.datum.state.kind !== "open" || isDemo(text) || !answerable(now, eventTime, answerBy)) continue;
      const kind = parseQuestion(text);
      if (kind === undefined) continue;
      try {
        const decision = await decide(kind, now, sources);
        if (decision === undefined) {
          log(`answer bot: ${q.id} can not be answered from its sources yet`);
          continue;
        }
        const { built } = await answer(rt.ctx, who.wallet, q.id, { answer: decision.verdict, evidenceUrl: decision.evidenceUrl });
        await rt.send(who, `answer ${q.id} ${decision.verdict}`, built);
        await between?.();
      } catch (error) {
        log(`answer bot: ${q.id}: ${errorText(error)}`);
        transient ||= isTransient(error);
      }
    }
  } catch (error) {
    log(`answer bot: ${errorText(error)}`);
    return { transient: isTransient(error) };
  }
  return { transient };
}

/**
 * The replay bot: on its own demo questions, and only there, it posts a
 * deliberately wrong answer for visitors to challenge. A new one is asked
 * every few minutes, so one is always open to challenge.
 */
export async function replayBotRound(rt: Runtime, sources: Sources, log: Log): Promise<{ transient: boolean }> {
  const who = rt.wallets.replay;
  if (!who) return { transient: false };
  let transient = false;
  try {
    const now = await nowOf(rt.ctx);
    const mine = mineOf(await listQuestions(rt.ctx), who, true);
    for (const q of mine) {
      const { text, eventTime, answerBy } = q.datum.question;
      if (q.datum.state.kind !== "open") continue;
      if (now >= answerBy) {
        await rt.send(who, `cancel ${q.id}`, await cancelAsk(rt.ctx, who.wallet, q.id));
        continue;
      }
      const kind = parseQuestion(text);
      if (!isDemo(text) || kind === undefined || !answerable(now, eventTime, answerBy)) continue;
      const truth = await decide(kind, now, sources);
      const wrong = truth && wrongVerdict(truth.verdict);
      if (wrong === undefined) continue;
      const evidenceUrl = `${truth!.evidenceUrl.split("#")[0]}#faked-for-the-demo`;
      const { built } = await answer(rt.ctx, who.wallet, q.id, { answer: wrong, evidenceUrl });
      await rt.send(who, `answer-wrong ${q.id} ${wrong}`, built);
    }
    if (replayDue(now, latestEvent(mine), rt.config.replayLeadMs, rt.config.replayEveryMs)) {
      const tip = (await sources.koiosTip()) ?? (await sources.blockfrostTip());
      if (tip === undefined) {
        log("replay bot: the chain tip can not be read; no demo question this round");
        return { transient: true };
      }
      const eventTime = minuteAfter(now + rt.config.replayLeadMs);
      const kind: Kind = { kind: "block", height: tip + Math.round((eventTime - now) / BLOCK_TIME_MS), eventTime };
      await askOne(rt, who, kind, now, true, false);
    }
  } catch (error) {
    log(`replay bot: ${errorText(error)}`);
    transient ||= isTransient(error);
  }
  return { transient };
}


/**
 * The match bot: the answer bot's wallet takes the other side of the offers
 * the question bot's wallet makes, so each question has a matched bet from two
 * different wallets before its event.
 */
export async function matchBotRound(rt: Runtime, log: Log, between?: () => Promise<unknown>): Promise<{ transient: boolean }> {
  const taker = rt.wallets.answerer;
  const maker = rt.wallets.asker;
  if (!taker || !maker || taker.address === maker.address) return { transient: false };
  let transient = false;
  try {
    const now = await nowOf(rt.ctx);
    const makerAddress = await payerAddress(rt.ctx, maker.wallet);
    const questions = new Map((await listQuestions(rt.ctx)).map((q) => [q.id, q] as const));
    for (const bet of await findBets(rt.ctx, rt.market)) {
      const d = bet.datum;
      if (d.kind !== "offer" || d.maker !== makerAddress || d.stake === MIN_STAKE) continue;
      const q = questions.get(d.questionId);
      if (q === undefined || q.datum.state.kind !== "open" || !matchable(now, q.datum.question, d.takerBy)) continue;
      try {
        const { built } = await take(rt.ctx, rt.market, taker.wallet, bet, { now });
        await rt.send(taker, `bet-take ${q.id}`, built);
        await between?.();
      } catch (error) {
        log(`match bot: ${q.id}: ${errorText(error)}`);
        transient ||= isTransient(error);
      }
    }
  } catch (error) {
    log(`match bot: ${errorText(error)}`);
    return { transient: isTransient(error) };
  }
  return { transient };
}

/** The answer bot's wallet sends its earnings back to the question bot's wallet. */
export async function recycleRound(rt: Runtime, log: Log): Promise<{ transient: boolean }> {
  const from = rt.wallets.answerer;
  const to = rt.wallets.asker;
  if (!from || !to || from.address === to.address) return { transient: false };
  try {
    const utxos = await from.wallet.getUtxos();
    const balance = utxos.reduce((n, u) => n + BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0"), 0n);
    const amount = recycleAmount(balance, rt.config.keepLovelace, 100_000_000n);
    if (amount === 0n) return { transient: false };
    const built = await rt.ctx.builder.build([output({ address: to.address, value: { lovelace: amount } })], { payer: from.wallet });
    await rt.send(from, `recycle ${amount / 1_000_000n} ada`, built);
    return { transient: false };
  } catch (error) {
    log(`recycle: ${errorText(error)}`);
    return { transient: isTransient(error) };
  }
}

/**
 * The jurors: each juror wallet holds court stake, and in every court on a
 * question these templates wrote it votes for what its own named source
 * shows. Each is an ordinary voter using the same builders as anyone; their
 * weight together is what keeps a handful of faucet wallets from deciding a
 * court, and no one of them holds most of it. They vote side by side, each
 * from its own wallet.
 */
export async function jurorRound(rt: Runtime, sources: Sources, log: Log): Promise<{ transient: boolean }> {
  try {
    const now = await nowOf(rt.ctx);
    // the vote's lower bound: the latest block's time, since a node checks a transaction against the slot after its tip
    const tip = await chainNow(rt.ctx.fetcher);
    const polls = await listPolls(rt.ctx);
    const questions = await listQuestions(rt.ctx);
    const settings = decodeCourtSettings((await findCourtSettings(rt.ctx)).output.plutusData!);
    const open: { q: (typeof questions)[number]; poll: (typeof polls)[number]; kind: NonNullable<ReturnType<typeof parseQuestion>> }[] = [];
    for (const q of questions) {
      if (q.datum.state.kind !== "disputed") continue;
      const poll = polls.find((p) => p.id === (q.datum.state as { proposalId: string }).proposalId);
      if (poll === undefined || poll.datum.status.kind !== "Voting") continue;
      if (now + 30_000 >= phases(poll.datum).votingEnd) continue;
      const kind = parseQuestion(q.datum.question.text);
      if (kind !== undefined) open.push({ q, poll, kind });
    }
    if (open.length === 0) return { transient: false };
    const results = await Promise.all(
      rt.jurors.map(async ({ wallet: who, price }) => {
        try {
          const mine = await findPositions(rt.ctx, keyHashOf(who.address));
          for (const { q, poll, kind } of open) {
            // one position per poll: a position that already carries a lock for this poll has voted
            if (mine.some((p) => p.datum.locks.some((l) => l.proposalId === poll.id))) continue;
            const truth = await decide(kind, now, pricesFrom(sources, price));
            if (truth === undefined) continue;
            const free = mine
              .filter((p) => p.stake >= settings.thresholds.vote && p.datum.locks.every((l) => l.unlockTime <= tip))
              .sort((a, b) => (a.stake < b.stake ? 1 : a.stake > b.stake ? -1 : 0))[0];
            if (free === undefined) {
              log(`${who.name}: no free position to vote in ${q.id}`);
              continue;
            }
            const { built } = await vote(rt.ctx, who.wallet, poll, free, OPTION_OF[truth.verdict], tip);
            await rt.send(who, `juror-vote ${q.id} ${truth.verdict}`, built);
            mine.splice(mine.indexOf(free), 1);
          }
          return false;
        } catch (error) {
          log(`${who.name}: ${errorText(error)}`);
          return isTransient(error);
        }
      }),
    );
    return { transient: results.some(Boolean) };
  } catch (error) {
    log(`juror: ${errorText(error)}`);
    return { transient: isTransient(error) };
  }
}
