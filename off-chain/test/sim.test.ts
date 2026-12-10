import { describe, expect, it } from "vitest";

import { STORE_URL } from "./devnet-env.js";
import { simEnv } from "./sim-env.js";
import { bringUp } from "./protocol.js";

// The simulated chain runs in the pass without a devnet; the devnet pass runs
// the same scenarios on the devnet.
import { checkCourtPayout, disputeToVerdict, expectFinal, type World } from "./scenarios.js";

describe.skipIf(STORE_URL !== "")("the spike on the simulated chain", () => {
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
