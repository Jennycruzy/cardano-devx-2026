import type { Protocol } from "./protocol";

/**
 * The transaction in which the court's vote was counted: the last one in the
 * poll's own history before the transaction that opened it and the one that
 * settled the question. The poll is found from the outputs of the challenge
 * transaction, so it works after the poll is gone from the court's address.
 */
export async function courtDecisionTx(protocol: Protocol, challengeHash: string, finalHash: string): Promise<string | undefined> {
  const prefix = protocol.ctx.scripts.proposal.hash;
  const outputs = await protocol.provider.fetchUTxOs(challengeHash);
  const unit = outputs.flatMap((o) => o.output.amount).find((a) => a.unit.startsWith(prefix))?.unit;
  if (unit === undefined) return undefined;
  const txs = await protocol.provider.assetTxs(unit);
  return pickDecision(txs.map((t) => t.hash), challengeHash, finalHash);
}

/** The last poll transaction that is neither the challenge nor the settling one. */
export function pickDecision(hashes: string[], challengeHash: string, finalHash: string): string | undefined {
  return hashes.filter((h) => h !== challengeHash && h !== finalHash).at(-1);
}

/** The poll a challenge opened (its unit) and the poll's own transactions, oldest first. */
export async function pollHistory(protocol: Protocol, challengeHash: string): Promise<{ pollId: string; hashes: string[] } | undefined> {
  const prefix = protocol.ctx.scripts.proposal.hash;
  const outputs = await protocol.provider.fetchUTxOs(challengeHash);
  const unit = outputs.flatMap((o) => o.output.amount).find((a) => a.unit.startsWith(prefix))?.unit;
  if (unit === undefined) return undefined;
  const txs = await protocol.provider.assetTxs(unit);
  return { pollId: unit.slice(prefix.length), hashes: txs.map((t) => t.hash) };
}

/** The transaction that opened the vote: the poll's first one after the challenge that made it. */
export function openedVoteTx(hashes: string[], challengeHash: string): string | undefined {
  return hashes.filter((h) => h !== challengeHash)[0];
}

/** Where this browser keeps the hash of its own vote in a poll. */
export const voteKey = (pollId: string) => `vote:${pollId}`;
