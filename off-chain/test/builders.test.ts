import { beforeAll, describe, expect, it } from "vitest";

import { chainNow, slotStart } from "../src/context.js";
import { dispute, expire } from "../src/court.js";
import { acceptDraft, tally } from "../src/dao.js";
import {
  answer,
  ask,
  cancelAsk,
  finaliseUnchallenged,
  payerAddress,
} from "../src/questions.js";
import { STORE_URL } from "./devnet-env.js";
import { bringUp, type Protocol, ANSWER_WINDOW } from "./protocol.js";
import {
  answerAs,
  askNow,
  courtSettingsAreFixed,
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
      voidRule: "void if unclear",
      requester: await payerAddress(ctx, w.actors.requester),
      reward: 100_000_000n,
      answerBy: slotStart(env.builder, now + 1_200_000),
    });
    await env.send(built, "ask");
    await failsWith("answer before the event", answer(ctx, w.actors.answerer, id, { answer: "yes" }));
  });

  it("answer_twice_is_refused", async () => {
    const w = await world();
    const id = await askNow(w);
    await answerAs(w, id, "yes");
    await failsWith("answer twice", answer(ctxOf(w), w.actors.answerer, id, { answer: "no" }));
  });

  it("cancel_after_an_answer_is_refused", async () => {
    const w = await world();
    const id = await askNow(w);
    await answerAs(w, id, "yes");
    await failsWith("cancel after answer", cancelAsk(ctxOf(w), w.actors.requester, id));
  });

  it("cancel_between_event_and_deadline_is_not_valid", async () => {
    const w = await world();
    const id = await askNow(w);
    await failsWith("cancel during the answering time", env.send(await cancelAsk(ctxOf(w), w.actors.requester, id)));
  });

  it("finalise_before_the_window_closes_is_not_valid", async () => {
    const w = await world();
    const id = await askNow(w);
    await answerAs(w, id, "yes");
    await failsWith(
      "finalise too early",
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
    await failsWith("dispute after the window", dispute(ctx, w.actors.judge, id, position!));
  });

  it("dispute_with_too_little_stake_fails", async () => {
    const w = await world();
    const id = await askNow(w);
    await answerAs(w, id, "yes");
    const [position] = await stakePositions(w, 99n);
    await failsWith("dispute with 99 of 100", dispute(ctxOf(w), w.actors.judge, id, position!));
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
    await failsWith("finalise a disputed answer", finaliseUnchallenged(ctx, w.actors.keeper, id));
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
    await failsWith("tally of nothing", tally(ctx, w.actors.keeper, await pollOf(w, pollId), []));
  });

  it("expire_with_a_winning_poll_fails", async () => {
    const w = await world();
    const ctx = ctxOf(w);
    const { id, tallyEnd } = await courtUntilTallied(w, "no");
    await env.waitUntil(tallyEnd);
    await failsWith("expire a poll that has a winner", expire(ctx, w.actors.keeper, id));
  });

  it("the_court_settings_can_not_be_changed", async () => {
    await courtSettingsAreFixed(await world());
  });
});
