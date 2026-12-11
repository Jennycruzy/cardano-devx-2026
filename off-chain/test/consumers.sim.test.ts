import { beforeAll, describe, it } from "vitest";

import { STORE_URL } from "./devnet-env.js";
import { protectionAttacks, protectionExpires, protectionPays, vestingOpensOnlyForTheSettledResult, vestingRefusesAnotherQuestion } from "./consumers.js";
import { bringUp, type Protocol } from "./protocol.js";
import { type World, worldFor } from "./scenarios.js";
import { simEnv } from "./sim-env.js";

// The contracts that act on a settled question, on the simulated chain: the
// builders' transactions run through the real validators.

describe.skipIf(STORE_URL !== "")("contracts that use a settled answer, on the simulated chain", () => {
  const env = simEnv();
  let protocol: Protocol;
  const world = (): Promise<World> => worldFor(env, protocol);

  beforeAll(async () => {
    protocol = await bringUp(env);
  });

  it("the library's vesting contract opens for a question settled yes, and only that vault", async () => {
    await vestingOpensOnlyForTheSettledResult(await world(), "yes");
  });
  it("the library's vesting contract opens for a question settled no, and only that vault", async () => {
    await vestingOpensOnlyForTheSettledResult(await world(), "no");
  });
  it("the library's vesting contract opens for a void question, and only that vault", async () => {
    await vestingOpensOnlyForTheSettledResult(await world(), "void");
  });
  it("a vault that names one question does not open for another question's record", async () => {
    await vestingRefusesAnotherQuestion(await world());
  });

  it("price protection pays the beneficiary on yes and the funder on no", async () => {
    await protectionPays(await world(), "yes");
  });
  it("price protection pays the funder on the other result", async () => {
    await protectionPays(await world(), "no");
  });
  it("price protection refunds the funder when the question is void", async () => {
    await protectionPays(await world(), "void");
  });
  it("price protection refuses two vaults in one transaction, a wrong payout, and a missing question", async () => {
    await protectionAttacks(await world());
  });
  it("price protection refunds the funder after the deadline when the question never settles", async () => {
    await protectionExpires(await world());
  });
});
