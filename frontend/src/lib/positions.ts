// Which of a person's court stake positions to use for which job.

import { CLAIM_DISPUTE, CLAIM_VOTE } from "@off/court-token";

export type PositionLike = { stake: bigint; datum: { locks: { unlockTime: number }[] } };

/** A position is free when none of its locks is still running. */
export const isFree = (p: PositionLike, now: number) => p.datum.locks.every((l) => l.unlockTime <= now);

/**
 * The smallest free position that meets `need` is used to challenge (so the big
 * one stays for voting). `exclude` keeps one position out, for the vote that
 * follows a challenge.
 */
export function pickFor<T extends PositionLike>(positions: T[], need: bigint, now: number, exclude?: T): T | undefined {
  return positions
    .filter((p) => p !== exclude && isFree(p, now) && p.stake >= need)
    .sort((a, b) => (a.stake < b.stake ? -1 : a.stake > b.stake ? 1 : 0))[0];
}

/** The position to vote with: the biggest free one. */
export function pickForVote<T extends PositionLike>(positions: T[], need: bigint, now: number, exclude?: T): T | undefined {
  return positions
    .filter((p) => p !== exclude && isFree(p, now) && p.stake >= need)
    .sort((a, b) => (a.stake < b.stake ? 1 : a.stake > b.stake ? -1 : 0))[0];
}

/**
 * Whether the wallet's positions are enough to challenge and then vote. A challenge uses up one
 * position (it stays locked while the court runs), so the vote needs a second, free one.
 */
export function courtReady<T extends PositionLike>(
  positions: T[],
  need: { create: bigint; vote: bigint },
  now: number,
): { challenge: boolean; vote: boolean } {
  const toChallenge = pickFor(positions, need.create, now);
  return {
    challenge: toChallenge !== undefined && pickForVote(positions, need.vote, now, toChallenge) !== undefined,
    vote: pickForVote(positions, need.vote, now) !== undefined,
  };
}

/** The stake positions a wallet still needs to challenge and then vote: none, one or both. */
export function positionsToLock(have: readonly { stake: bigint }[], t: { create: bigint; vote: bigint }): bigint[] {
  const amounts: bigint[] = [];
  if (!have.some((x) => x.stake >= t.create)) amounts.push(CLAIM_DISPUTE);
  if (!have.some((x) => x.stake >= t.vote && x.stake !== CLAIM_DISPUTE)) amounts.push(CLAIM_VOTE);
  return amounts;
}
