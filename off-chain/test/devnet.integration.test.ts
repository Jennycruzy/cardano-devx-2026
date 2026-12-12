import { afterAll, beforeAll, describe, it } from "vitest";

import { devnetEnv, STORE_URL } from "./devnet-env.js";
import type { Env } from "./env.js";
import { bringUp, type Protocol } from "./protocol.js";
import {
  attacks,
  authorityVouches,
  betSettles,
  betsOpenWhereCancellingEnds,
  cancelled,
  courtSettingsAreFixed,
  courtTokenIsCapped,
  disputeToVerdict,
  noVerdict,
  settingsChange,
  unchallenged,
  worldFor,
} from "./scenarios.js";

// Runs only against a live Yaci devnet (INDEXER_URL, set by `just test` in
// devnet/). The scenarios run side by side, each with its own people, on one
// deployment (the one that closes Settings deploys its own).

const live = STORE_URL !== "";

describe.skipIf(!live)("standing answer on a Yaci devnet", () => {
  let env: Env;
  let protocol: Protocol;
  const world = () => worldFor(env, protocol);

  beforeAll(async () => {
    env = await devnetEnv();
    protocol = await bringUp(env);
  });

  afterAll(() => {
    if (!env) return;
    const rows = env.log.map(
      (l) =>
        `${l.step.padEnd(24)} size ${String(l.size).padStart(6)} B   mem ${String(l.mem).padStart(9)}   steps ${String(l.steps).padStart(12)}   fee ${l.fee}`,
    );
    console.log(`\ntransactions (size in bytes, execution units)\n${rows.join("\n")}\n`);
  });

  it.concurrent("a wrong answer is disputed and the court sides with the disputer", async () => {
    await disputeToVerdict(await world(), "no");
  });
  it.concurrent("the vote is closed and counted in one go, the count sent before the closing is in a block", async () => {
    await disputeToVerdict(await world(), "no", "normal", true);
  });
  it.concurrent("the court picks void", async () => {
    await disputeToVerdict(await world(), "void");
  });
  it.concurrent("the court confirms the answer", async () => {
    await disputeToVerdict(await world(), "yes");
  });
  it.concurrent("no votes: the poll ends without a winner and the question expires", async () => {
    await noVerdict(await world(), "no votes");
  });
  it.concurrent("a poll closed on its own: the question expires after the grace period", async () => {
    await noVerdict(await world(), "poll closed alone");
  });
  it.concurrent("draft never accepted: the poll is rejected and the question expires", async () => {
    await noVerdict(await world(), "draft rejected");
  });
  it.concurrent("an unchallenged answer is paid once its window closes", async () => {
    await unchallenged(await world());
  });
  it.concurrent("a requester takes back an unanswered question", async () => {
    await cancelled(await world());
  });
  it.concurrent("a poll that lists our effects, or a copy of a question, can not end ours", async () => {
    await attacks(await world());
  });
  it.concurrent("the court token is capped and claimed once", async () => {
    await courtTokenIsCapped(await world());
  });
  it.concurrent("the court settings can not be changed by anyone", async () => {
    await courtSettingsAreFixed(await world());
  });
  it.concurrent("fields at their size limits still fit in a transaction", async () => {
    await disputeToVerdict(await world(), "no", "max");
  });
  it.concurrent("a bet can be taken only once the question can no longer be cancelled", async () => {
    await betsOpenWhereCancellingEnds(await world());
  });
  it.concurrent("a bet on an unchallenged answer is paid to the winner", async () => {
    await betSettles(await world(), "unchallenged");
  });
  it.concurrent("a bet on a court verdict is paid to the winner", async () => {
    await betSettles(await world(), "court no");
  });
  it.concurrent("a bet on a void question is refunded in full", async () => {
    await betSettles(await world(), "court void");
  });
  it.concurrent("the authority credential passes only for the settled result", async () => {
    await authorityVouches(await world());
  });
  it.concurrent("a question keeps its terms when Settings change or close", async () => {
    const own = await bringUp(env);
    await settingsChange(await worldFor(env, own), own.deployer);
  });
});
