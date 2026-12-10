import { describe, expect, it } from "vitest";
import { simEnv } from "./sim-env.js";
import { bringUp } from "./protocol.js";

describe("bring up on the simulated chain", () => {
  it("deploys", async () => {
    const env = simEnv();
    const { deployment } = await bringUp(env);
    console.log(env.log.map((l) => `${l.step} size=${l.size} mem=${l.mem} steps=${l.steps}`).join("\n"));
    expect(Object.keys(deployment.ctx.refs).length).toBe(7);
  }, 120_000);
});

import { checkCourtPayout, disputeToVerdict, expectFinal, type World } from "./scenarios.js";

describe("the spike on the simulated chain", () => {
  it("a wrong answer is disputed and the court sides with the disputer", async () => {
    const env = simEnv();
    const { deployment, actors } = await bringUp(env);
    const w: World = { env, deployment, actors };
    const { id, finaliseTx } = await disputeToVerdict(w, "no");
    await expectFinal(w, id, "no", "court");
    await checkCourtPayout(w, id, finaliseTx, actors.judge);
    console.log(env.log.map((l) => `${l.step} size=${l.size} mem=${l.mem} steps=${l.steps}`).join("\n"));
  }, 300_000);
});
