// Which of a person's court stake positions to use for which job.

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
export function pickForVote<T extends PositionLike>(positions: T[], need: bigint, now: number): T | undefined {
  return positions
    .filter((p) => isFree(p, now) && p.stake >= need)
    .sort((a, b) => (a.stake < b.stake ? 1 : a.stake > b.stake ? -1 : 0))[0];
}
