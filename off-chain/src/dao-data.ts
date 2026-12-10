import type {
  ProposalDatum,
  StakePositionDatum,
  VoteDatum,
} from "@contracts-library/meshjs";
import { deserializeDatum } from "@meshsdk/core";

// Decoders for the court's datums, read back from the chain. The library
// builds these datums but has no way to read them.

type Json = {
  constructor?: number | bigint;
  fields?: Json[];
  int?: number | bigint;
  bytes?: string;
  list?: Json[];
};

const field = (j: Json, i: number): Json => {
  const f = j.fields?.[i];
  if (f === undefined) throw new Error(`missing field ${i}`);
  return f;
};
const idx = (j: Json): number => {
  if (j.constructor === undefined || typeof j.constructor === "function")
    throw new Error("not a constructor");
  return Number(j.constructor);
};
const int = (j: Json): number => Number(j.int);
const big = (j: Json): bigint => BigInt(j.int as number | bigint);
const bytes = (j: Json): string => j.bytes as string;
const list = (j: Json): Json[] => j.list ?? [];

const credential = (j: Json) => ({
  kind: idx(j) === 1 ? ("script" as const) : ("key" as const),
  hash: bytes(field(j, 0)),
});
const option = <T>(j: Json, f: (v: Json) => T): T | null =>
  idx(j) === 0 ? f(field(j, 0)) : null;

export function decodeProposalDatum(cbor: string): ProposalDatum {
  const j = deserializeDatum<Json>(cbor);
  const th = field(j, 0);
  const tm = field(j, 1);
  const st = field(j, 3);
  const status: ProposalDatum["status"] =
    idx(st) === 0
      ? { kind: "Draft", cosigningStake: big(field(st, 0)) }
      : idx(st) === 1
        ? { kind: "Voting" }
        : { kind: "Tally", votes: list(field(st, 0)).map(big) };
  return {
    thresholds: {
      create: big(field(th, 0)),
      cosign: big(field(th, 1)),
      accept: big(field(th, 2)),
      vote: big(field(th, 3)),
      execute: big(field(th, 4)),
    },
    timingConfig: {
      draftLength: int(field(tm, 0)),
      votingLength: int(field(tm, 1)),
      tallyLength: int(field(tm, 2)),
    },
    startTime: int(field(j, 2)),
    status,
    results: list(field(j, 4)).map(bytes),
  };
}

export function decodeStakeDatum(cbor: string): StakePositionDatum {
  const j = deserializeDatum<Json>(cbor);
  return {
    owner: credential(field(j, 0)),
    delegatee: option(field(j, 1), credential),
    locks: list(field(j, 2)).map((l) => ({
      proposalId: bytes(field(l, 0)),
      unlockTime: int(field(l, 1)),
      stake: big(field(l, 2)),
    })),
  };
}

export function decodeVoteDatum(cbor: string): VoteDatum {
  const j = deserializeDatum<Json>(cbor);
  return {
    stakeOwner: credential(field(j, 0)),
    proposal: bytes(field(j, 1)),
    votedOption: int(field(j, 2)),
    stake: big(field(j, 3)),
  };
}

/** The court's settings as stored on chain: its thresholds, phase lengths and validator hashes, and any proposed change. */
export function decodeCourtSettings(cbor: string) {
  const j = deserializeDatum<Json>(cbor);
  const current = field(j, 0);
  const th = field(current, 0);
  const tm = field(current, 1);
  return {
    thresholds: {
      create: big(field(th, 0)),
      cosign: big(field(th, 1)),
      accept: big(field(th, 2)),
      vote: big(field(th, 3)),
      execute: big(field(th, 4)),
    },
    timings: {
      draftLength: int(field(tm, 0)),
      votingLength: int(field(tm, 1)),
      tallyLength: int(field(tm, 2)),
    },
    stakeValidator: bytes(field(current, 2)),
    proposalValidator: bytes(field(current, 3)),
    voteValidator: bytes(field(current, 4)),
    /** A change waiting to be applied: always absent in a court that was launched through the gate. */
    pending: idx(field(j, 1)) === 0,
  };
}
