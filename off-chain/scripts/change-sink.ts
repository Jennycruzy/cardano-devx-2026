// Point the sink (where the bonds of a court without a result go) at the
// address of the script that has no spending path, so those bonds can never be
// spent by anyone, the operator included. Run with the settings authority's
// wallet. The first run proposes the change; once the apply delay has passed,
// run it again to make the change current.

import { chainNow } from "../src/context.js";
import { lockedForeverScript } from "../src/court-token.js";
import { addressOf } from "../src/scripts.js";
import { fetchSettings, applyTerms, proposeTerms } from "../src/settings.js";
import { ctx, provider, recorder, wallet } from "./live.js";

const sinkAddress = addressOf(lockedForeverScript(), ctx.networkId);

const authority = await wallet(process.env.WALLET ?? "deployer");
const { send } = recorder("settings");
const { state } = await fetchSettings(ctx);
const now = await chainNow(provider);

if (state.pending === undefined || state.pending === null) {
  if (state.terms.sinkAddress === sinkAddress) {
    console.log("the sink is already the locked address");
  } else {
    const { built, applyAfter } = await proposeTerms(ctx, authority, { ...state.terms, sinkAddress }, { now: now - 90_000 });
    await send("propose-sink", built, authority);
    console.log(`proposed sink ${sinkAddress}; can be applied after ${new Date(applyAfter).toISOString()}`);
  }
} else if (state.pending.terms.sinkAddress !== sinkAddress) {
  throw new Error("a different change is waiting; apply it first");
} else if (now < state.pending.applyAfter) {
  console.log(`a change is waiting; it can be applied after ${new Date(state.pending.applyAfter).toISOString()}`);
} else {
  await send("apply-sink", await applyTerms(ctx, authority, now - 90_000), authority);
}
