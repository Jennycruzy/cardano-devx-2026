import { output, scriptAddress, serializeAddressObj } from "@meshsdk/core";
import { beforeAll, describe, expect, it } from "vitest";

import {
  betToData,
  cancelBet,
  findBets,
  offer,
  settle,
  take,
  timeoutBet,
} from "../src/bet.js";

import { build, chainNow, slotStart } from "../src/context.js";
import { dispute, expire, overdueAfter } from "../src/court.js";
import { endProposalParts } from "@contracts-library/meshjs";
import { acceptDraft, createStakePosition, endVoting, findPositions, phases, proposalAddress, tally } from "../src/dao.js";
import {
  answer,
  ask,
  cancelAsk,
  finaliseUnchallenged,
  keyHashOf,
  payerAddress,
  requireQuestion,
} from "../src/questions.js";
import { STORE_URL } from "./devnet-env.js";
import { bringUp, type Protocol, ANSWER_WINDOW } from "./protocol.js";
import {
  answerAs,
  marketOf,
  paidTo,
  askNow,
  askBettable,
  afterEvent,
  courtSettingsAreFixed,
  courtTokenIsCapped,
  deployResumes,
  courtUntilTallied,
  ctxOf,
  failsWith,
  pollOf,
  stakePositions,
  type World,
  worldFor,
} from "./scenarios.js";
import { simEnv } from "./sim-env.js";

// What each builder refuses, on the simulated chain. A transaction is
// refused either by a validator (the build fails) or by the ledger (the
// chain will not take it yet or any more).

describe.skipIf(STORE_URL !== "")("builders refuse what the protocol refuses", () => {
  const env = simEnv();
  let protocol: Protocol;
  const world = (): Promise<World> => worldFor(env, protocol);

  beforeAll(async () => {
    protocol = await bringUp(env);
  });

  it("answer_before_event_is_refused", async () => {
    const w = await world();
    const ctx = ctxOf(w);
    const now = await chainNow(env.fetcher);
    const { built, id } = await ask(ctx, w.actors.requester, {
      text: "Will it happen?",
      source: "the news",
      eventTime: slotStart(env.builder, now + 600_000),
      cancelBy: slotStart(env.builder, now + 300_000),
      voidRule: "void if unclear",
      requester: await payerAddress(ctx, w.actors.requester),
      reward: 100_000_000n,
      answerBy: slotStart(env.builder, now + 1_200_000),
    });
    await env.send(built, "ask");
    await failsWith("answer before the event", /is not before until/, answer(ctx, w.actors.answerer, id, { answer: "yes" }));
  });

  it("answer_twice_is_refused", async () => {
    const w = await world();
    const id = await askNow(w);
    await answerAs(w, id, "yes");
    await failsWith("answer twice", "the question is not open", answer(ctxOf(w), w.actors.answerer, id, { answer: "no" }));
  });

  it("cancel_after_an_answer_is_refused", async () => {
    const w = await world();
    const id = await askNow(w);
    await answerAs(w, id, "yes");
    await failsWith("cancel after answer", "only an open question can be cancelled", cancelAsk(ctxOf(w), w.actors.requester, id));
  });

  it("cancel_after_the_cancel_time_is_refused_by_the_builder", async () => {
    const w = await world();
    const id = await askNow(w);
    await expect(cancelAsk(ctxOf(w), w.actors.requester, id)).rejects.toThrow(/cancel time has passed/);
  });

  it("finalise_before_the_window_closes_is_not_valid", async () => {
    const w = await world();
    const id = await askNow(w);
    await answerAs(w, id, "yes");
    await failsWith(
      "finalise too early", "not valid yet",
      env.send(await finaliseUnchallenged(ctxOf(w), w.actors.keeper, id)),
    );
  });

  it("late_dispute_fails", async () => {
    const w = await world();
    const ctx = ctxOf(w);
    const id = await askNow(w);
    const at = await answerAs(w, id, "yes");
    const [position] = await stakePositions(w, 100n);
    env.sim.advanceTo(at + ANSWER_WINDOW + 5_000);
    // the validator's own refusal is covered by the on-chain tests; the builder stops it first, in plain words
    await failsWith("dispute after the window", /too late to challenge/, dispute(ctx, w.actors.judge, id, position!));
  });

  it("a_dispute_with_less_than_its_dispute_window_left_still_lands", async () => {
    const w = await world();
    const ctx = ctxOf(w);
    const id = await askNow(w);
    const at = await answerAs(w, id, "yes");
    const [position] = await stakePositions(w, 100n);
    // less time left than the dispute window: the validity must stop before the window shuts
    env.sim.advanceTo(at + ANSWER_WINDOW - ctx.timing.disputeTtlMs / 2);
    const { built, pollId } = await dispute(ctx, w.actors.judge, id, position!);
    await env.send(built, "dispute");
    const poll = await pollOf(w, pollId);
    expect(poll.datum.startTime).toBeLessThan(at + ANSWER_WINDOW);
    expect((await requireQuestion(ctx, id)).datum.state.kind).toBe("disputed");
  });

  it("a_dispute_too_close_to_the_window_end_is_refused_in_plain_words", async () => {
    const w = await world();
    const ctx = ctxOf(w);
    const id = await askNow(w);
    const at = await answerAs(w, id, "yes");
    const [position] = await stakePositions(w, 100n);
    const now = at + ANSWER_WINDOW - ctx.timing.disputeLeadMs + 500;
    await expect(dispute(ctx, w.actors.judge, id, position!, now)).rejects.toThrow(/too late to challenge/);
  });

  it("two_stake_positions_build_at_once_on_outputs_set_apart_for_them", async () => {
    const w = await world();
    const ctx = ctxOf(w);
    const me = await payerAddress(ctx, w.actors.judge);
    const before = (await findPositions(ctx, keyHashOf(me))).length;
    // everything is built before anything is sent, as the app does for one press
    const prepare = await ctx.builder.build(
      [output({ label: "seed", address: me, value: { lovelace: 10_000_000n } }), output({ label: "seed", address: me, value: { lovelace: 10_000_000n } })],
      { payer: w.actors.judge },
    );
    const seeds = prepare.outputs.filter((o) => o.label === "seed").map((o) => ({ txHash: o.txHash, outputIndex: o.outputIndex }));
    const first = await createStakePosition(ctx, w.actors.judge, 100n, [prepare], seeds.slice(1));
    const second = await createStakePosition(ctx, w.actors.judge, 200n, [prepare, first.built], []);
    for (const [i, b] of [prepare, first.built, second.built].entries()) await env.send(b, `lock ${i + 1}`);
    const after = await findPositions(ctx, keyHashOf(me));
    expect(after.length).toBe(before + 2);
    expect(after.map((p) => p.stake)).toEqual(expect.arrayContaining([100n, 200n]));
  });

  it("dispute_with_too_little_stake_fails", async () => {
    const w = await world();
    const id = await askNow(w);
    await answerAs(w, id, "yes");
    const [position] = await stakePositions(w, 99n);
    await failsWith("dispute with 99 of 100", /script evaluation failed: Spend\[\d\] failed/, dispute(ctxOf(w), w.actors.judge, id, position!));
  });

  it("a_disputed_answer_can_not_be_finalised_unchallenged", async () => {
    const w = await world();
    const ctx = ctxOf(w);
    const id = await askNow(w);
    const at = await answerAs(w, id, "yes");
    const [position] = await stakePositions(w, 100n);
    const { built } = await dispute(ctx, w.actors.judge, id, position!);
    await env.send(built, "dispute");
    env.sim.advanceTo(at + ANSWER_WINDOW + 1_000);
    await failsWith("finalise a disputed answer", "the question is not answered", finaliseUnchallenged(ctx, w.actors.keeper, id));
  });

  it("a_tally_needs_a_vote", async () => {
    const w = await world();
    const ctx = ctxOf(w);
    const id = await askNow(w);
    await answerAs(w, id, "yes");
    const [position] = await stakePositions(w, 100n);
    const { built, pollId } = await dispute(ctx, w.actors.judge, id, position!);
    await env.send(built, "dispute");
    await env.send(await acceptDraft(ctx, w.actors.keeper, await pollOf(w, pollId)), "accept-draft");
    await failsWith("tally of nothing", "not in its tally stage", tally(ctx, w.actors.keeper, await pollOf(w, pollId), []));
  });

  it("expire_with_a_winning_poll_fails", async () => {
    const w = await world();
    const ctx = ctxOf(w);
    const { id, tallyEnd } = await courtUntilTallied(w, "no");
    await env.waitUntil(tallyEnd);
    await failsWith("expire a poll that has a winner", /script evaluation failed: Spend\[\d\] failed/, expire(ctx, w.actors.keeper, id));
  });

  it("expire_refuses_a_poll_the_indexer_does_not_list_unless_its_burn_is_confirmed", async () => {
    const w = await world();
    const ctx = ctxOf(w);
    const id = await askNow(w);
    await answerAs(w, id, "yes");
    const [position] = await stakePositions(w, 100n);
    const { built, pollId } = await dispute(ctx, w.actors.judge, id, position!);
    await env.send(built, "dispute");
    // an indexer that has lost the poll: it is still on chain, nothing burned it
    const gap = Object.create(ctx.fetcher) as typeof ctx.fetcher;
    gap.fetchAddressUTxOs = async (address, asset) =>
      address === proposalAddress(ctx) ? [] : ctx.fetcher.fetchAddressUTxOs(address, asset);
    const blind = { ...ctx, fetcher: gap };
    const q = await requireQuestion(ctx, id);
    const late = overdueAfter(
      (q.datum.state as { at: number }).at,
      q.datum.terms,
    );
    const message = await failsWith("expire on a gap in the indexer", "burn is not confirmed", expire(blind, w.actors.keeper, id, late + 1));
    expect(message).toContain("burn is not confirmed");
  });

  it("expire_refuses_a_closed_poll_while_the_token_history_can_not_be_read", async () => {
    const w = await world();
    const ctx = ctxOf(w);
    const id = await askNow(w);
    await answerAs(w, id, "yes");
    const [position] = await stakePositions(w, 100n);
    const { built, pollId } = await dispute(ctx, w.actors.judge, id, position!);
    await env.send(built, "dispute");
    const poll = await pollOf(w, pollId);
    await env.send(await acceptDraft(ctx, w.actors.keeper, poll), "accept-draft");
    await env.waitUntil(phases(poll.datum).votingEnd);
    await env.send(await endVoting(ctx, w.actors.keeper, await pollOf(w, pollId)), "end-voting");
    await env.waitUntil(phases(poll.datum).tallyEnd);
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
        w.actors.keeper,
      ),
      "close-poll",
    );
    const q = await requireQuestion(ctx, id);
    const late = overdueAfter((q.datum.state as { at: number }).at, q.datum.terms);
    await env.waitUntil(late + 1_000);
    env.sim.historyDown = true;
    try {
      const message = await failsWith("expire with no history", "burn is not confirmed", expire(ctx, w.actors.keeper, id));
      expect(message).toContain("burn is not confirmed");
    } finally {
      env.sim.historyDown = false;
    }
    await env.send(await expire(ctx, w.actors.keeper, id), "expire");
  });

  it("the_court_token_is_capped_and_claimed_once", async () => {
    await courtTokenIsCapped(await world());
  });

  it("a_deployment_can_be_run_again_and_only_does_what_is_missing", async () => {
    await deployResumes(await world());
  });

  it("the_court_settings_can_not_be_changed", async () => {
    await courtSettingsAreFixed(await world());
  });

  // ---- bets

  const stake = 2_400_000n;

  async function offered(w: World, id: string, takerBy?: number) {
    const ctx = ctxOf(w);
    const market = marketOf(w);
    const tx = await offer(ctx, market, w.actors.requester, {
      questionId: id,
      side: "yes",
      stake,
      takerBy: takerBy ?? (await chainNow(env.fetcher)) + 3_600_000,
    });
    await env.send(tx, "bet-offer");
    const bet = (await findBets(ctx, market)).find((b) => b.utxo.input.txHash === tx.txHash)!;
    return { ctx, market, bet };
  }

  it("an_offer_that_stays_open_to_the_last_minutes_before_the_event_is_refused", async () => {
    const w = await world();
    const id = await askBettable(w);
    const base = ctxOf(w);
    const ctx = { ...base, timing: { ...base.timing, takeLeadMs: 600_000 } };
    const q = await requireQuestion(ctx, id);
    await failsWith(
      "offer open until the event", "offers must close at least",
      offer(ctx, marketOf(w), w.actors.requester, { questionId: id, side: "yes", stake, takerBy: q.datum.question.eventTime }),
    );
    await failsWith(
      "offer open until the last second", "offers must close at least",
      offer(ctx, marketOf(w), w.actors.requester, { questionId: id, side: "yes", stake, takerBy: q.datum.question.eventTime - 599_000 }),
    );
  });

  it("a_bet_over_the_cap_is_refused_by_the_builder_and_by_the_script", async () => {
    const w = await world();
    const id = await askBettable(w);
    const ctx = ctxOf(w);
    const market = marketOf(w);
    const takerBy = (await chainNow(env.fetcher)) + 3_600_000;
    await failsWith(
      "offer over the cap", "the stake is over the cap",
      offer(ctx, market, w.actors.requester, { questionId: id, side: "yes", stake: 2_600_000n, takerBy }),
    );
    // an offer made without the builder runs no script, but it can not be taken
    const q = await requireQuestion(ctx, id);
    const over = {
      kind: "offer" as const,
      questionId: id,
      side: "yes" as const,
      maker: await payerAddress(ctx, w.actors.requester),
      stake: 2_600_000n,
      takerBy,
    };
    const tx = await build(
      ctx,
      [output({ address: market.address, value: { lovelace: over.stake }, datum: { type: "inline", data: betToData(over) } })],
      w.actors.requester,
    );
    await env.send(tx, "bet-offer-over-cap");
    const bet = (await findBets(ctx, market)).find((b) => b.utxo.input.txHash === tx.txHash)!;
    await failsWith("take over the cap", /script evaluation failed: Spend\[\d\] failed/, take(ctx, market, w.actors.keeper, bet));
    // ... and its maker can still take it back
    await env.send(await cancelBet(ctx, market, w.actors.requester, bet), "bet-cancel");
    void q;
  });

  it("a_bet_on_a_settled_question_can_not_be_taken", async () => {
    const w = await world();
    const id = await askBettable(w);
    const { ctx, market, bet } = await offered(w, id);
    await afterEvent(w, id);
    const at = await answerAs(w, id, "yes");
    env.sim.advanceTo(at + ANSWER_WINDOW);
    await env.send(await finaliseUnchallenged(ctx, w.actors.keeper, id), "finalise");
    await failsWith("take after the record", "already settled", take(ctx, market, w.actors.keeper, bet));
  });

  it("a_bet_can_not_be_taken_once_an_answer_is_posted", async () => {
    const w = await world();
    const id = await askBettable(w);
    const { ctx, market, bet } = await offered(w, id);
    await afterEvent(w, id);
    await answerAs(w, id, "yes");
    await failsWith("take after the answer", "already has an answer", take(ctx, market, w.actors.keeper, bet));
  });

  it("a_bet_can_not_be_taken_after_the_event_time", async () => {
    const w = await world();
    const id = await askBettable(w);
    const { ctx, market, bet } = await offered(w, id);
    await afterEvent(w, id);
    await failsWith("take after the event", "event time has passed", take(ctx, market, w.actors.keeper, bet));
  });

  it("an_offer_that_can_never_be_taken_is_refused_by_the_builder", async () => {
    const w = await world();
    const id = await askNow(w);
    const ctx = ctxOf(w);
    const market = marketOf(w);
    const past = (await chainNow(env.fetcher)) - 1_000;
    await failsWith(
      "offer already out of time",
      "out of time",
      offer(ctx, market, w.actors.requester, { questionId: id, side: "yes", stake: 2_400_000n, takerBy: past }),
    );
  });

  it("an_offer_that_ran_out_of_time_is_refused_by_the_builder_when_taken", async () => {
    const w = await world();
    const id = await askNow(w);
    const { ctx, market, bet } = await offered(w, id, (await chainNow(env.fetcher)) + 60_000);
    await failsWith("take too late", "out of time", take(ctx, market, w.actors.keeper, bet, { now: (await chainNow(env.fetcher)) + 120_000 }));
  });

  it("an_offer_whose_value_is_not_its_stake_is_refused_by_the_builder_when_taken", async () => {
    const w = await world();
    const id = await askNow(w);
    const { ctx, market, bet } = await offered(w, id);
    const short = { ...bet, utxo: { ...bet.utxo, output: { ...bet.utxo.output, amount: [{ unit: "lovelace", quantity: "1" }] } } };
    await failsWith("take a short offer", "not its stake", take(ctx, market, w.actors.keeper, short));
  });

  it("a_script_maker_is_told_to_cancel_with_its_own_credential", async () => {
    const w = await world();
    const id = await askNow(w);
    const { ctx, market, bet } = await offered(w, id);
    const scriptMaker = serializeAddressObj(scriptAddress("0a".repeat(28)), 0);
    const asScript = { ...bet, datum: { ...bet.datum, maker: scriptMaker } as typeof bet.datum };
    await failsWith("cancel for a script maker", "the maker is a script", cancelBet(ctx, market, w.actors.requester, asScript));
  });

  it("a_bet_is_not_settled_before_the_question", async () => {
    const w = await world();
    const id = await askBettable(w);
    const { ctx, market, bet } = await offered(w, id);
    const { built } = await take(ctx, market, w.actors.keeper, bet);
    await env.send(built, "bet-take");
    const matched = (await findBets(ctx, market)).find((b) => b.utxo.input.txHash === built.txHash)!;
    await failsWith("settle an open question", "not settled yet", settle(ctx, market, w.actors.keeper, matched));
  });

  it("a_matched_bet_is_refunded_once_the_question_never_settled", async () => {
    const w = await world();
    const id = await askBettable(w);
    const { ctx, market, bet } = await offered(w, id);
    const { built, matched } = await take(ctx, market, w.actors.keeper, bet);
    await env.send(built, "bet-take");
    const live = (await findBets(ctx, market)).find((b) => b.utxo.input.txHash === built.txHash)!;
    // too early
    await failsWith("timeout before settle_by", "not valid yet", env.send(await timeoutBet(ctx, market, w.actors.answerer, live)));
    env.sim.advanceTo(matched.settleBy);
    const refund = await timeoutBet(ctx, market, w.actors.answerer, live);
    await env.send(refund, "bet-timeout");
    expect(paidTo(refund, matched.maker)).toBe(stake);
    expect(paidTo(refund, matched.taker)).toBe(stake);
  });

  it("a_bet_whose_question_has_a_record_is_not_refunded", async () => {
    const w = await world();
    const id = await askBettable(w);
    const { ctx, market, bet } = await offered(w, id);
    const { built, matched } = await take(ctx, market, w.actors.keeper, bet);
    await env.send(built, "bet-take");
    const live = (await findBets(ctx, market)).find((b) => b.utxo.input.txHash === built.txHash)!;
    await afterEvent(w, id);
    const at = await answerAs(w, id, "no");
    env.sim.advanceTo(at + ANSWER_WINDOW);
    await env.send(await finaliseUnchallenged(ctx, w.actors.keeper, id), "finalise");
    env.sim.advanceTo(matched.settleBy);
    await failsWith("timeout with a record", /script evaluation failed: Spend\[\d\] failed/, timeoutBet(ctx, market, w.actors.answerer, live));
    // the bet is paid from the record instead
    await env.send((await settle(ctx, market, w.actors.keeper, live)).built, "bet-settle");
  });
});
