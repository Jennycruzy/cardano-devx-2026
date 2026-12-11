import { type RefScripts } from "./context.js";
import { type OutRef, type ProtocolParams } from "./scripts.js";

// What a deployment is saved as: public chain data only. The parameters fix
// every script and address; the steps and reference outputs let an
// interrupted run carry on where it stopped. No key or phrase is ever in it.

export type DeploymentRecord = {
  network: string;
  params: ProtocolParams;
  /** The court token's seed output and whole supply. */
  courtToken: { seed: OutRef; cap: bigint };
  /** Transaction hashes by step. */
  steps: Record<string, string>;
  refs: RefScripts;
  /** Every script's hash and address, for readers of the record. */
  scripts?: Record<string, { hash: string; address: string }>;
  /** The fee the bet market is derived with. */
  bet?: { feeBps: number; feeAddress: string };
  /** The address of the demo answering bot. */
  demo?: { botAddress: string };
  /** The court token a stake is made of, as policy id and asset name (hex). */
  courtStake?: { policyId: string; assetName: string };
};

const BIGINT_FIELDS = ["create", "cosign", "accept", "vote", "execute"] as const;

type Wire = Omit<DeploymentRecord, "params" | "courtToken"> & {
  params: Omit<ProtocolParams, "courtThresholds"> & { courtThresholds: Record<string, string> };
  courtToken: { seed: OutRef; cap: string };
};

/** The record as JSON text. */
export function encodeRecord(record: DeploymentRecord): string {
  const t = record.params.courtThresholds as unknown as Record<string, bigint>;
  const wire: Wire = {
    ...record,
    params: {
      ...record.params,
      courtThresholds: Object.fromEntries(BIGINT_FIELDS.map((k) => [k, t[k]!.toString()])),
    },
    courtToken: { seed: record.courtToken.seed, cap: record.courtToken.cap.toString() },
  };
  return JSON.stringify(wire, null, 2) + "\n";
}

/** Read a record back. Throws on text that is not a whole record. */
export function decodeRecord(text: string): DeploymentRecord {
  const wire = JSON.parse(text) as Wire;
  const t = wire.params?.courtThresholds;
  if (!wire.network || !wire.params || !t || !wire.courtToken || !wire.steps || !wire.refs) {
    throw new Error("not a deployment record");
  }
  return {
    ...wire,
    params: {
      ...wire.params,
      courtThresholds: Object.fromEntries(BIGINT_FIELDS.map((k) => [k, BigInt(t[k]!)])) as unknown as ProtocolParams["courtThresholds"],
    },
    courtToken: { seed: wire.courtToken.seed, cap: BigInt(wire.courtToken.cap) },
  };
}
