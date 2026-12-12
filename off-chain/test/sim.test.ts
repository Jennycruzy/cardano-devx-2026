import { beforeAll, describe, it } from "vitest";

import { STORE_URL } from "./devnet-env.js";
import { bringUp, type Protocol } from "./protocol.js";
import {
  attacks,
  authorityVouches,
  betsOpenWhereCancellingEnds,
  betSettles,
  cancelled,
  disputeToVerdict,
  noVerdict,
  settingsChange,
  unchallenged,
  type World,
  worldFor,
} from "./scenarios.js";
import { simEnv } from "./sim-env.js";

// Every scenario on the simulated chain: the builders' transactions are run
// through the real validators, with no devnet. The devnet pass (when a devnet
// is up) runs them again on the devnet, so this file steps aside then.

describe.skipIf(STORE_URL !== "")("on the simulated chain", () => {
  const env = simEnv();
  let protocol: Protocol;
  // every scenario has its own people: wallets are not shared between runs
  const world = (): Promise<World> => worldFor(env, protocol);

  beforeAll(async () => {
    protocol = await bringUp(env);
  });

  it("an unchallenged answer is paid once its window closes", async () => { await unchallenged(await world()); });
  it("a requester takes back an unanswered question", async () => { await cancelled(await world()); });
  it("the court sides with the disputer", async () => { await disputeToVerdict(await world(), "no"); });
  it("the vote is closed and counted in one go, the count built on the closing's own output", async () => { await disputeToVerdict(await world(), "no", "normal", true); });
  it("the court confirms the answer", async () => { await disputeToVerdict(await world(), "yes"); });
  it("the court picks void", async () => { await disputeToVerdict(await world(), "void"); });
  it("no votes: the poll ends without a winner and the question expires", async () => { await noVerdict(await world(), "no votes"); });
  it("a poll closed on its own: the question expires after the grace period", async () => { await noVerdict(await world(), "poll closed alone"); });
  it("draft never accepted: the poll is rejected and the question expires", async () => { await noVerdict(await world(), "draft rejected"); });
  it("a poll that lists our effects, or a copy of a question, can not end ours", async () => { await attacks(await world()); });
  it("fields at their size limits still fit in a transaction", async () => {
    await disputeToVerdict(await world(), "no", "max");
  });

  it("a bet can be taken only once the question can no longer be cancelled", async () => { await betsOpenWhereCancellingEnds(await world()); });
  it("a bet on an unchallenged answer is paid to the winner", async () => { await betSettles(await world(), "unchallenged"); });
  it("a bet on a court verdict is paid to the winner", async () => { await betSettles(await world(), "court no"); });
  it("a bet on a void question is refunded in full", async () => { await betSettles(await world(), "court void"); });
  it("the authority credential passes only for the settled result", async () => { await authorityVouches(await world()); });

  it("a question keeps its terms when Settings change or close", async () => {
    const own = simEnv();
    const protocol = await bringUp(own);
    await settingsChange(await worldFor(own, protocol), protocol.deployer);
  });
});
