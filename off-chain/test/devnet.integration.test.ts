import { afterAll, beforeAll, describe, it } from "vitest";

import { devnetEnv, STORE_URL } from "./devnet-env.js";
import type { Env } from "./env.js";
import { bringUp } from "./protocol.js";
import { checkCourtPayout, disputeToVerdict, expectFinal, type World } from "./scenarios.js";

// Runs only against a live Yaci devnet (INDEXER_URL, set by `just test` in
// devnet/). One deployment is shared by every scenario.

const live = STORE_URL !== "";

describe.skipIf(!live)("standing answer on a Yaci devnet", () => {
  let env: Env;
  let w: World;

  beforeAll(async () => {
    env = await devnetEnv();
    const up = await bringUp(env);
    w = { env, ...up };
  });

  afterAll(() => {
    if (!env) return;
    const rows = env.log.map(
      (l) => `${l.step.padEnd(24)} size ${String(l.size).padStart(6)} B   mem ${String(l.mem).padStart(9)}   steps ${String(l.steps).padStart(12)}   fee ${l.fee}`,
    );
    console.log(`\ntransactions (size in bytes, execution units)\n${rows.join("\n")}\n`);
  });

  it("a wrong answer is disputed and the court sides with the disputer", async () => {
    const { id, finaliseTx } = await disputeToVerdict(w, "no");
    await expectFinal(w, id, "no", "court");
    await checkCourtPayout(w, id, finaliseTx, w.actors.judge);
  });
});
