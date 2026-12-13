import {
  type BuiltTx,
  type IFetcher,
  type ISubmitter,
  type PartEntry,
  type TxBuilder,
  type TxWallet,
  type Utxo,
  type UTxO,
} from "@meshsdk/core";

import { type ProtocolParams, type ProtocolScripts } from "./scripts.js";

/**
 * How long the transactions that carry an upper validity bound stay valid, and
 * which clock their start is read from. A bound that passes before the
 * transaction is mined makes it useless, so public networks get minutes and
 * read the later of the chain's last block and the local clock (a block can be
 * a minute behind). A local chain has second-long blocks and its own clock.
 */
export type Timing = {
  /** Answering and cancelling an open question. */
  answerTtlMs: number;
  /** Opening a dispute: the poll starts when this ends, or when the challenge window shuts if that is sooner. */
  disputeTtlMs: number;
  /**
   * A challenge is refused this long before the challenge window shuts: it
   * needs that much time to reach a block before the window's end, which is
   * also the last moment its validity can run to.
   */
  disputeLeadMs: number;
  /** Taking an offered bet. */
  takeTtlMs: number;
  /** Proposing new terms. */
  proposeTtlMs: number;
  /** An offer closes this long before the event, so nobody takes it once the result is nearly known. Zero on a test chain. */
  takeLeadMs: number;
  /** Start from `Date.now()` when it is later than the last block. */
  useWallClock: boolean;
};

/** Preview, preprod and mainnet. */
export const PUBLIC_TIMING: Timing = {
  answerTtlMs: 240_000,
  disputeTtlMs: 180_000,
  disputeLeadMs: 90_000,
  takeTtlMs: 240_000,
  proposeTtlMs: 240_000,
  takeLeadMs: 600_000,
  useWallClock: true,
};

/** A devnet or the simulated chain. */
export const LOCAL_TIMING: Timing = {
  answerTtlMs: 30_000,
  disputeTtlMs: 8_000,
  disputeLeadMs: 2_000,
  takeTtlMs: 30_000,
  proposeTtlMs: 120_000,
  takeLeadMs: 0,
  useWallClock: false,
};

/** How many times the dispute window the answer window and the draft phase must last. */
export const DISPUTE_TTL_MULTIPLE = 3;

/**
 * The answer window and the poll's draft phase must each be several times the
 * dispute window, or a dispute that is still being mined could land after
 * them.
 */
export function assertTimingFits(
  timing: Timing,
  terms: { answerWindow: number },
  court: { draftLength: number },
): void {
  const least = DISPUTE_TTL_MULTIPLE * timing.disputeTtlMs;
  if (terms.answerWindow < least) {
    throw new Error(`the answer window (${terms.answerWindow} ms) must be at least ${least} ms, ${DISPUTE_TTL_MULTIPLE} times the dispute window`);
  }
  if (court.draftLength < least) {
    throw new Error(`the draft phase (${court.draftLength} ms) must be at least ${least} ms, ${DISPUTE_TTL_MULTIPLE} times the dispute window`);
  }
}

/** Reads chain state and submits. Every Mesh provider is both. */
export type Provider = IFetcher & ISubmitter;

/** Who pays for a transaction, gets its change, and signs it. */
export type Payer = TxWallet;

/** A deployed reference script: the output that holds it. */
export type RefScript = { txHash: string; outputIndex: number };

/** Reference scripts by script hash. Optional: a script without one is attached. */
export type RefScripts = Record<string, RefScript>;

/**
 * What every builder needs: a Mesh `TxBuilder` for the network, the protocol's
 * scripts, and (once deployed) the outputs that hold them as reference
 * scripts. Build one with `protocolContext`.
 */
export type ProtocolContext = {
  timing: Timing;
  builder: TxBuilder;
  fetcher: IFetcher;
  networkId: 0 | 1;
  params: ProtocolParams;
  scripts: ProtocolScripts;
  refs: RefScripts;
};

export function protocolContext(input: {
  timing?: Timing;
  builder: TxBuilder;
  fetcher: IFetcher;
  networkId: 0 | 1;
  params: ProtocolParams;
  scripts: ProtocolScripts;
  refs?: RefScripts;
}): ProtocolContext {
  return { ...input, timing: input.timing ?? PUBLIC_TIMING, refs: input.refs ?? {} };
}

type Json = Record<string, unknown>;

/**
 * Swap every script that is attached to a part for a reference to its
 * deployed copy, when there is one. The library's builders attach scripts;
 * this keeps transactions small without changing what they do.
 */
export function useRefs(parts: readonly PartEntry[] | PartEntry, refs: RefScripts): PartEntry[] {
  const visit = (entry: PartEntry): PartEntry[] => {
    if (Array.isArray(entry)) return entry.flatMap(visit);
    if (!entry) return [];
    const part = entry as unknown as Json;
    const witness = part.witness as Json | undefined;
    const script = witness?.script as Json | undefined;
    const hash = script?.scriptHash as string | undefined;
    if (script?.type === "attached" && hash !== undefined && refs[hash] !== undefined) {
      const ref = refs[hash];
      return [
        {
          ...part,
          witness: {
            ...witness,
            script: {
              type: "reference",
              input: { transaction_id: ref.txHash, index: ref.outputIndex },
              version: script.version,
              scriptHash: hash,
            },
          },
        } as unknown as PartEntry,
      ];
    }
    return [entry];
  };
  return visit(parts as PartEntry);
}

/**
 * Build `parts` with `payer` paying. Scripts that have a deployed reference
 * are referenced instead of attached. `canSelect` limits which of the
 * payer's outputs may be spent to pay.
 */
export function build(
  ctx: ProtocolContext,
  parts: PartEntry,
  payer: Payer,
  canSelect?: (utxo: Utxo) => boolean,
  after?: readonly BuiltTx[],
): Promise<BuiltTx> {
  return ctx.builder.build(useRefs(parts, ctx.refs), {
    payer,
    ...(canSelect && { canSelect }),
    // transactions sent just before this one and not yet in a block: their inputs are not spent again and their outputs can be
    ...(after !== undefined && after.length > 0 && { after }),
  });
}

/** POSIX ms of the latest block: the chain's "now". */
export async function chainNow(fetcher: IFetcher): Promise<number> {
  const block = await fetcher.get("blocks/latest");
  return Number(block.time) * 1000;
}

/**
 * The time a transaction with an upper bound is planned from: the chain's
 * latest block, or the local clock when that is later and the context says to
 * trust it.
 */
export async function nowOf(ctx: ProtocolContext): Promise<number> {
  const chain = await chainNow(ctx.fetcher);
  return ctx.timing.useWallClock ? Math.max(chain, Date.now()) : chain;
}

/** The start of the slot that contains `time`, on the builder's network. */
export function slotStart(builder: TxBuilder, time: number): number {
  return builder.timeAt(builder.slotAt(time));
}

/** The start of the first slot that begins at or after `time`: a lower bound there is never before `time`. */
export function slotCeil(builder: TxBuilder, time: number): number {
  const start = slotStart(builder, time);
  return start >= time ? start : builder.timeAt(builder.slotAt(time) + 1);
}

/** Lovelace held by a UTxO. */
export function lovelaceOf(utxo: UTxO): bigint {
  return BigInt(utxo.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0");
}

/** The quantity of `unit` (policy id + hex name) a UTxO holds. */
export function quantityOf(utxo: UTxO, unit: string): bigint {
  return BigInt(utxo.output.amount.find((a) => a.unit === unit)?.quantity ?? "0");
}
