import {
  acceptDraftParts,
  createStakePositionParts,
  endVotingStageParts,
  type ProposalDatum,
  proposalScriptAddress,
  SETTINGS_TOKEN_NAME,
  type StakePositionDatum,
  settingsScriptAddress,
  stakeScriptAddress,
  tallyParts,
  type VoteDatum,
  voteParts,
  voteScriptAddress,
} from "@contracts-library/meshjs";
import {
  type BuiltTx,
  pubKeyAddress,
  serializeAddressObj,
  toMeshUtxo,
  type UTxO,
} from "@meshsdk/core";

import { build, chainNow, type Payer, type ProtocolContext, quantityOf } from "./context.js";
import { decodeProposalDatum, decodeStakeDatum, decodeVoteDatum } from "./dao-data.js";
import { keyHashOf, payerAddress } from "./questions.js";

// The court is a contracts-library DAO: stake positions hold the court token,
// a proposal is one poll, and votes are tallied by anyone. These are the
// steps around a poll. Each returns the built, UNSIGNED transaction. All of
// them can be run by anyone: nothing here needs a key the protocol holds.

export const stakeAddress = (ctx: ProtocolContext) => stakeScriptAddress(ctx.scripts.stake, ctx.networkId);
export const proposalAddress = (ctx: ProtocolContext) =>
  proposalScriptAddress(ctx.scripts.proposal, ctx.networkId);
export const voteAddress = (ctx: ProtocolContext) => voteScriptAddress(ctx.scripts.vote, ctx.networkId);

/** The unit of the court token. */
export const courtTokenUnit = (ctx: ProtocolContext) => ctx.params.courtToken.policyId + ctx.params.courtToken.name;

/** The court token a stake position holds. */
export const stakeOf = (ctx: ProtocolContext, utxo: UTxO) => quantityOf(utxo, courtTokenUnit(ctx));

/** The court's settings UTxO. */
export async function findCourtSettings(ctx: ProtocolContext): Promise<UTxO> {
  const address = settingsScriptAddress(ctx.scripts.courtSettings, ctx.networkId);
  const unit = ctx.scripts.courtSettings.hash + SETTINGS_TOKEN_NAME;
  const utxo = (await ctx.fetcher.fetchAddressUTxOs(address, unit)).find(
    (u) => u.output.plutusData !== undefined,
  );
  if (utxo === undefined) throw new Error(`the court settings are not at ${address}`);
  return utxo;
}

export type Position = { utxo: UTxO; datum: StakePositionDatum; stake: bigint };
export type Poll = { utxo: UTxO; datum: ProposalDatum; id: string };
export type VoteUtxo = { utxo: UTxO; datum: VoteDatum };

/** Whether the output holds a token of the policy. A datum at a script address proves nothing by itself: anyone can send one there. */
const holdsPolicy = (utxo: UTxO, policy: string) => utxo.output.amount.some((a) => a.unit.startsWith(policy));

/** The decoded datum, or undefined for an output that is not one of ours. */
function tryDecode<T>(utxo: UTxO, decode: (cbor: string) => T): T | undefined {
  if (utxo.output.plutusData === undefined) return undefined;
  try {
    return decode(utxo.output.plutusData);
  } catch {
    return undefined;
  }
}

/** The stake positions owned by the key `keyHash`. Outputs without the stake NFT, or with an unreadable datum, are skipped. */
export async function findPositions(ctx: ProtocolContext, keyHash: string): Promise<Position[]> {
  const utxos = await ctx.fetcher.fetchAddressUTxOs(stakeAddress(ctx));
  return utxos.flatMap((utxo) => {
    if (!holdsPolicy(utxo, ctx.scripts.stake.hash)) return [];
    const datum = tryDecode(utxo, decodeStakeDatum);
    return datum !== undefined && datum.owner.kind === "key" && datum.owner.hash === keyHash
      ? [{ utxo, datum, stake: stakeOf(ctx, utxo) }]
      : [];
  });
}

/** Every stake position of the court, whoever owns it. Outputs without the stake NFT, or with an unreadable datum, are skipped. */
export async function listPositions(ctx: ProtocolContext): Promise<Position[]> {
  const utxos = await ctx.fetcher.fetchAddressUTxOs(stakeAddress(ctx));
  return utxos.flatMap((utxo) => {
    if (!holdsPolicy(utxo, ctx.scripts.stake.hash)) return [];
    const datum = tryDecode(utxo, decodeStakeDatum);
    return datum === undefined ? [] : [{ utxo, datum, stake: stakeOf(ctx, utxo) }];
  });
}

/** Every open poll: the outputs at the proposal address that hold a proposal NFT and a readable datum. */
export async function listPolls(ctx: ProtocolContext): Promise<Poll[]> {
  const utxos = await ctx.fetcher.fetchAddressUTxOs(proposalAddress(ctx));
  const prefix = ctx.scripts.proposal.hash;
  return utxos.flatMap((utxo) => {
    const unit = utxo.output.amount.find((a) => a.unit.startsWith(prefix))?.unit;
    const datum = tryDecode(utxo, decodeProposalDatum);
    return unit === undefined || datum === undefined ? [] : [{ utxo, id: unit.slice(prefix.length), datum }];
  });
}

/** The poll `id`, or undefined when it has ended. */
export async function findPoll(ctx: ProtocolContext, id: string): Promise<Poll | undefined> {
  const utxos = await ctx.fetcher.fetchAddressUTxOs(proposalAddress(ctx), ctx.scripts.proposal.hash + id);
  for (const utxo of utxos) {
    const datum = tryDecode(utxo, decodeProposalDatum);
    if (datum !== undefined) return { utxo, id, datum };
  }
  return undefined;
}

/**
 * Whether the poll's token was burned on chain: its
 * mint and burn history lists a burn. The history is a chain record (the
 * same on every indexer), so an indexer that merely lacks the poll (lag, a
 * gap) does not count; when the history can not be read the answer is false.
 */
export async function pollBurnConfirmed(ctx: ProtocolContext, id: string): Promise<boolean> {
  const unit = ctx.scripts.proposal.hash + id;
  try {
    const history = (await ctx.fetcher.get(`assets/${unit}/history?count=100`)) as
      | { mint_type?: string; quantity?: number | string }[]
      | undefined;
    // a poll token is minted once, so any burn in its history is its end
    return Array.isArray(history) && history.some((h) => h.mint_type === "BURN" || Number(h.quantity) < 0);
  } catch {
    return false;
  }
}

/** The votes cast in poll `id` that have not been tallied yet: outputs holding a vote NFT with a readable datum. */
export async function findVotes(ctx: ProtocolContext, id: string): Promise<VoteUtxo[]> {
  const utxos = await ctx.fetcher.fetchAddressUTxOs(voteAddress(ctx));
  return utxos.flatMap((utxo) => {
    if (!holdsPolicy(utxo, ctx.scripts.vote.hash)) return [];
    const datum = tryDecode(utxo, decodeVoteDatum);
    return datum !== undefined && datum.proposal === id ? [{ utxo, datum }] : [];
  });
}

/** When each phase of a poll ends (POSIX ms). */
export function phases(datum: ProposalDatum) {
  const draftEnd = datum.startTime + datum.timingConfig.draftLength;
  const votingEnd = draftEnd + datum.timingConfig.votingLength;
  const tallyEnd = votingEnd + datum.timingConfig.tallyLength;
  return { draftEnd, votingEnd, tallyEnd };
}

/**
 * How a poll in its tally stage would close: with the index of the option
 * that won (a single highest count at or above the execute threshold), or
 * with no winner.
 */
export function winnerOf(datum: ProposalDatum): number | null {
  if (datum.status.kind !== "Tally") return null;
  const votes = datum.status.votes;
  const top = votes.reduce((a, b) => (b > a ? b : a), 0n);
  if (top < datum.thresholds.execute) return null;
  const at = votes.map((v, i) => (v === top ? i : -1)).filter((i) => i >= 0);
  return at.length === 1 ? at[0]! : null;
}

// --------------------------------------------------------- stake positions

/**
 * Lock `tokens` of the court token in a new stake position owned by the
 * payer's key. A transaction can create only one position (the library's
 * stake policy mints exactly one NFT per transaction).
 */
export async function createStakePosition(
  ctx: ProtocolContext,
  payer: Payer,
  tokens: bigint,
): Promise<{ built: BuiltTx; position: { txHash: string; outputIndex: number } | null }> {
  const snapshot = await ctx.builder.readPayer(payer);
  const seed = snapshot.utxos.find((u) => Object.keys(u.value).length === 1);
  if (seed === undefined) throw new Error("the payer has no plain-lovelace output to seed a position");
  const keyHash = keyHashOf(snapshot.changeAddress);
  const built = await build(
    ctx,
    createStakePositionParts({
      script: ctx.scripts.stake,
      seedUtxo: toMeshUtxo(seed),
      owner: { keyHash },
      datum: { owner: { kind: "key", hash: keyHash }, delegatee: null, locks: [] },
      stakedTokens: [{ unit: courtTokenUnit(ctx), quantity: tokens.toString() }],
      networkId: ctx.networkId,
    }),
    payer,
  );
  const out = built.outputs.find((o) => o.address === stakeAddress(ctx));
  return { built, position: out ? { txHash: built.txHash, outputIndex: out.outputIndex } : null };
}

/**
 * Create one stake position per amount. The library lets a transaction mint
 * only one position, so this is one transaction per position: each is passed
 * to `send` (which signs, submits and waits) before the next is built.
 */
export async function createStakePositions(
  ctx: ProtocolContext,
  payer: Payer,
  amounts: bigint[],
  send: (built: BuiltTx) => Promise<void>,
): Promise<{ txHash: string; outputIndex: number }[]> {
  const positions: { txHash: string; outputIndex: number }[] = [];
  for (const amount of amounts) {
    const { built, position } = await createStakePosition(ctx, payer, amount);
    await send(built);
    if (position === null) throw new Error("the position output is missing");
    positions.push(position);
  }
  return positions;
}

// ------------------------------------------------------------------- steps

/** Move a draft to voting. Valid until the draft ends. */
export async function acceptDraft(ctx: ProtocolContext, payer: Payer, poll: Poll): Promise<BuiltTx> {
  return build(
    ctx,
    acceptDraftParts({
      script: ctx.scripts.proposal,
      proposalUtxo: poll.utxo,
      datum: poll.datum,
      continuationDatum: { ...poll.datum, status: { kind: "Voting" } },
    }),
    payer,
  );
}

/**
 * Cast the whole stake of `position` for option `option` (0 = Yes, 1 = No,
 * 2 = Void) of a poll that is voting.
 */
export async function vote(
  ctx: ProtocolContext,
  payer: Payer,
  poll: Poll,
  position: Position,
  option: number,
  now?: number,
): Promise<{ built: BuiltTx; vote: { txHash: string; outputIndex: number } | null }> {
  const validFrom = now ?? (await chainNow(ctx.fetcher));
  const { draftEnd, votingEnd } = phases(poll.datum);
  void draftEnd;
  const owner = position.datum.owner;
  const voteDatum: VoteDatum = { stakeOwner: owner, proposal: poll.id, votedOption: option, stake: position.stake };
  const stakeDatum: StakePositionDatum = {
    ...position.datum,
    locks: [
      ...position.datum.locks.filter((l) => l.unlockTime > validFrom),
      { proposalId: poll.id, unlockTime: votingEnd, stake: position.stake },
    ],
  };
  const built = await build(
    ctx,
    voteParts({
      voteScript: ctx.scripts.vote,
      stakeScript: ctx.scripts.stake,
      stakeUtxo: position.utxo,
      stakeDatum,
      proposalUtxo: poll.utxo,
      proposalDatum: poll.datum,
      settingsUtxo: await findCourtSettings(ctx),
      voteDatum,
      validFrom,
      networkId: ctx.networkId,
    }),
    payer,
  );
  const out = built.outputs.find((o) => o.address === voteAddress(ctx));
  return { built, vote: out ? { txHash: built.txHash, outputIndex: out.outputIndex } : null };
}

/** Close the voting stage and start the tally. Valid once voting has ended. */
export async function endVoting(
  ctx: ProtocolContext,
  payer: Payer,
  poll: Poll,
  now?: number,
): Promise<BuiltTx> {
  const validFrom = now ?? (await chainNow(ctx.fetcher));
  return build(
    ctx,
    endVotingStageParts({
      script: ctx.scripts.proposal,
      proposalUtxo: poll.utxo,
      datum: poll.datum,
      validFrom,
      continuationDatum: {
        ...poll.datum,
        status: { kind: "Tally", votes: poll.datum.results.map(() => 0n) },
      },
    }),
    payer,
  );
}

/**
 * Count votes. A tally transaction handles one poll and at least one vote;
 * each vote's lovelace goes back to its owner. A vote that is not tallied
 * before the poll's tally stage ends never counts.
 */
export async function tally(
  ctx: ProtocolContext,
  payer: Payer,
  poll: Poll,
  votes: VoteUtxo[],
): Promise<BuiltTx> {
  if (poll.datum.status.kind !== "Tally") throw new Error("the poll is not in its tally stage");
  if (votes.length === 0) throw new Error("a tally needs at least one vote");
  const counted = [...poll.datum.status.votes];
  for (const v of votes) {
    const slot = v.datum.votedOption;
    counted[slot] = (counted[slot] ?? 0n) + v.datum.stake;
  }
  return build(
    ctx,
    tallyParts({
      script: ctx.scripts.proposal,
      proposalUtxo: poll.utxo,
      settingsUtxo: await findCourtSettings(ctx),
      datum: poll.datum,
      continuationDatum: { ...poll.datum, status: { kind: "Tally", votes: counted } },
      voteScript: ctx.scripts.vote,
      votes: votes.map((v) => {
        if (v.datum.stakeOwner.kind !== "key") throw new Error("vote owner is not a key");
        return {
          voteUtxo: v.utxo,
          ownerAddress: serializeAddressObj(pubKeyAddress(v.datum.stakeOwner.hash), ctx.networkId),
        };
      }),
    }),
    payer,
  );
}

export { keyHashOf, payerAddress };
