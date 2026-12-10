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
  builder: TxBuilder;
  fetcher: IFetcher;
  networkId: 0 | 1;
  params: ProtocolParams;
  scripts: ProtocolScripts;
  refs: RefScripts;
};

export function protocolContext(input: {
  builder: TxBuilder;
  fetcher: IFetcher;
  networkId: 0 | 1;
  params: ProtocolParams;
  scripts: ProtocolScripts;
  refs?: RefScripts;
}): ProtocolContext {
  return { ...input, refs: input.refs ?? {} };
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
): Promise<BuiltTx> {
  return ctx.builder.build(useRefs(parts, ctx.refs), { payer, ...(canSelect && { canSelect }) });
}

/** POSIX ms of the latest block: the chain's "now". */
export async function chainNow(fetcher: IFetcher): Promise<number> {
  const block = await fetcher.get("blocks/latest");
  return Number(block.time) * 1000;
}

/** The start of the slot that contains `time`, on the builder's network. */
export function slotStart(builder: TxBuilder, time: number): number {
  return builder.timeAt(builder.slotAt(time));
}

/** Lovelace held by a UTxO. */
export function lovelaceOf(utxo: UTxO): bigint {
  return BigInt(utxo.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0");
}

/** The quantity of `unit` (policy id + hex name) a UTxO holds. */
export function quantityOf(utxo: UTxO, unit: string): bigint {
  return BigInt(utxo.output.amount.find((a) => a.unit === unit)?.quantity ?? "0");
}
