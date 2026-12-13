// Closing a court's vote and counting it before the count window shuts.
//
// The count window is two minutes and a block on the test network comes about
// every twenty seconds, with gaps of a minute and more. So the vote is closed
// with a lower bound at the end of voting itself (not at the latest block's
// time), the counting is built on the closing's own output before the chain
// has it, and both are sent together the moment a node can take the closing:
// they land in the same block. The same signed bytes are sent again every few
// seconds until both are in a block or the window shuts; nothing is rebuilt
// once it has been sent.

import { landInOrder, waitForSlot, type Landable, type LandDeps, type Landed } from "../../off-chain/src/land.ts";

export type Signable = Landable & { sign(): Promise<unknown> };

export type CourtDeps = LandDeps & { slotMs: number };

export type Prepared = { txs: Signable[]; votes: number };

/**
 * Wait until a node can take a transaction valid from `from`, then build
 * (reading the votes only now, when no more can be cast), sign, and land
 * everything before `by`.
 */
export async function closeThenCount(
  from: number,
  by: number,
  prepare: () => Promise<Prepared>,
  deps: CourtDeps,
): Promise<{ landed: Landed[]; votes: number; tipAtSend: number }> {
  const tipAtSend = await waitForSlot(from, deps.slotMs, by, deps);
  const { txs, votes } = await prepare();
  for (const tx of txs) await tx.sign();
  const landed = await landInOrder(txs, by, deps);
  return { landed, votes, tipAtSend };
}

/** Land already built counting transactions, sent together, before `by`. */
export async function countNow(by: number, txs: Signable[], deps: CourtDeps): Promise<Landed[]> {
  for (const tx of txs) await tx.sign();
  return landInOrder(txs, by, deps);
}

/**
 * The chain reads a court step needs, made safe to repeat: a failed look at
 * the chain counts as "not seen yet" and "no newer block", so a busy API
 * never stops the sending.
 */
export function forgivingDeps(raw: { tipTime(): Promise<number>; seen(txHash: string): Promise<boolean> }, slotMs: number, log?: (line: string) => void): CourtDeps {
  let lastTip = 0;
  return {
    slotMs,
    async tipTime() {
      try {
        lastTip = Math.max(lastTip, await raw.tipTime());
      } catch {
        // keep the last block seen
      }
      return lastTip;
    },
    async seen(txHash) {
      try {
        return await raw.seen(txHash);
      } catch {
        return false;
      }
    },
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    ...(log && { log }),
  };
}

/** What the keeper needs to know of a juror's stake position to pick it for a vote. */
export type JurorPosition = { stake: bigint; datum: { locks: { proposalId: string; unlockTime: number }[] } };

/**
 * The position a juror votes with in poll `pollId`: its largest one that has
 * not voted in that poll. A lock left by a vote in another court does not
 * stop it (the court library takes one vote per position per poll), so a
 * juror's whole stake votes in every court, even when courts overlap.
 */
export function votingPosition<P extends JurorPosition>(mine: readonly P[], pollId: string, voteThreshold: bigint): P | undefined {
  return mine
    .filter((p) => p.stake >= voteThreshold && !p.datum.locks.some((l) => l.proposalId === pollId))
    .sort((a, b) => (a.stake < b.stake ? 1 : a.stake > b.stake ? -1 : 0))[0];
}
