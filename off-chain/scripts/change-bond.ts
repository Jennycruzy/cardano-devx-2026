// Change the bond new questions are asked with. Run with the settings
// authority's wallet. The first run proposes the change; once the apply delay
// has passed, run it again to make the change current.
//
//   BOND_ADA   the new bond in ada (default 100)

import { chainNow } from "../src/context.js";
import { fetchSettings, applyTerms, proposeTerms } from "../src/settings.js";
import { ctx, provider, recorder, wallet } from "./live.js";

const ada = Number(process.env.BOND_ADA ?? "100");
if (!Number.isFinite(ada) || ada <= 0) throw new Error("BOND_ADA must be a positive number");
const bond = BigInt(Math.round(ada * 1_000_000));

const authority = await wallet(process.env.WALLET ?? "deployer");
const { send } = recorder("settings");
const { state } = await fetchSettings(ctx);
const now = await chainNow(provider);

if (state.pending === undefined || state.pending === null) {
  if (state.terms.bond === bond) {
    console.log("the bond is already current");
  } else {
    const { built, applyAfter } = await proposeTerms(ctx, authority, { ...state.terms, bond }, { now: now - 90_000 });
    await send("propose-bond", built, authority);
    console.log(`proposed; can be applied after ${new Date(applyAfter).toISOString()}`);
  }
} else if (now < state.pending.applyAfter) {
  console.log(`a change is waiting; it can be applied after ${new Date(state.pending.applyAfter).toISOString()}`);
} else {
  await send("apply-bond", await applyTerms(ctx, authority, now - 90_000), authority);
}
