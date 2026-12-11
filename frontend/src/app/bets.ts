import type { BetUtxo } from "@off/bet";
import type { Protocol } from "../chain/protocol";
import * as act from "./actions";
import type { Signer } from "./state";

type W = { signer: Signer | null; run: act.Run };

function env(w: W, p: Protocol) {
  if (!w.signer) throw new Error("Make a test wallet first.");
  return { p, signer: w.signer, run: w.run };
}

export const settle = (w: W, p: Protocol, bet: BetUtxo) => act.settleBet(env(w, p), bet);
export const refund = (w: W, p: Protocol, bet: BetUtxo) => act.refundBet(env(w, p), bet);
