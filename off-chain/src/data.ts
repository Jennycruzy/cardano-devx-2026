import { addressToData } from "@contracts-library/meshjs";
import {
  type Data,
  deserializeDatum,
  mConStr,
  mConStr0,
  mConStr1,
  mConStr2,
  mConStr3,
  pubKeyAddress,
  scriptAddress,
  serializeAddressObj,
} from "@meshsdk/core";

// Plutus data for the answer script: the question datum, the terms, the
// redeemers. The shapes mirror on-chain/lib/standing_answer/types.ak
// field for field; every constructor index is the declaration order there.
//
// Like the other modules in this package, nothing here needs Node.

/** What a question can be answered with. */
export type Verdict = "yes" | "no" | "void";

/** How a question was settled. */
export type Resolution = "unchallenged" | "court" | "expired" | "cancelled";

/** The rules a question lives under, copied from Settings when it is asked. */
export type Terms = {
  /** Milliseconds after an answer during which it can be challenged. */
  answerWindow: number;
  /** The exact bond in lovelace. */
  bond: bigint;
  feeBps: number;
  /** Bech32 address that receives the fee. */
  feeAddress: string;
  /** Script hashes of the effects that stand for Yes, No and Void. */
  effectYes: string;
  effectNo: string;
  effectVoid: string;
  /** Longest allowed court (draft + voting + tally), in milliseconds. */
  maxCourt: number;
  /** Bech32 address that receives the bonds of a court without a result. */
  sinkAddress: string;
  maxBetPerBondBps: number;
  /** Lovelace kept with the question record on top of the reward. */
  recordAda: bigint;
};

/** What is asked. Fixed when the question is created. */
export type Question = {
  text: string;
  source: string;
  /** POSIX ms. Nobody can answer before this time. */
  eventTime: number;
  voidRule: string;
  /** Bech32 address of the requester. */
  requester: string;
  reward: bigint;
  /** POSIX ms. The last moment an answer can be given. */
  answerBy: number;
  /** POSIX ms, at or before the event time. A question can be cancelled only before it; bets can be taken only from it. */
  cancelBy: number;
};

export type State =
  | { kind: "open" }
  | {
      kind: "answered";
      answer: Verdict;
      answerer: string;
      at: number;
      evidenceUrl: string;
    }
  | {
      kind: "disputed";
      answer: Verdict;
      answerer: string;
      disputer: string;
      at: number;
      evidenceUrl: string;
      /** Hex name of the court proposal token. */
      proposalId: string;
    }
  | { kind: "final"; answer: Verdict; evidenceUrl: string; how: Resolution };

export type AnswerDatum = { question: Question; terms: Terms; state: State };

const VERDICTS: Verdict[] = ["yes", "no", "void"];
const RESOLUTIONS: Resolution[] = ["unchallenged", "court", "expired", "cancelled"];

const utf8Hex = (text: string) => Buffer.from(text, "utf-8").toString("hex");
const utf8Text = (hex: string) => Buffer.from(hex, "hex").toString("utf-8");

export const verdictToData = (verdict: Verdict): Data => mConStr(VERDICTS.indexOf(verdict), []);

/** The verdict an effect script hash stands for under `terms`, if any. */
export function verdictOfEffect(terms: Terms, effect: string): Verdict | null {
  if (effect === terms.effectYes) return "yes";
  if (effect === terms.effectNo) return "no";
  if (effect === terms.effectVoid) return "void";
  return null;
}

/** The effect script hash that stands for `verdict` under `terms`. */
export function effectOfVerdict(terms: Terms, verdict: Verdict): string {
  return verdict === "yes" ? terms.effectYes : verdict === "no" ? terms.effectNo : terms.effectVoid;
}

export function termsToData(t: Terms): Data {
  return mConStr0([
    t.answerWindow,
    t.bond,
    t.feeBps,
    addressToData(t.feeAddress),
    t.effectYes,
    t.effectNo,
    t.effectVoid,
    t.maxCourt,
    addressToData(t.sinkAddress),
    t.maxBetPerBondBps,
    t.recordAda,
  ]);
}

/** The value of the Settings UTxO: `AnswerSettings { terms }`. */
export const answerSettingsToData = (terms: Terms): Data => mConStr0([termsToData(terms)]);

export function questionToData(q: Question): Data {
  return mConStr0([
    utf8Hex(q.text),
    utf8Hex(q.source),
    q.eventTime,
    utf8Hex(q.voidRule),
    addressToData(q.requester),
    q.reward,
    q.answerBy,
    q.cancelBy,
  ]);
}

export function stateToData(s: State): Data {
  switch (s.kind) {
    case "open":
      return mConStr0([]);
    case "answered":
      return mConStr1([
        verdictToData(s.answer),
        addressToData(s.answerer),
        s.at,
        utf8Hex(s.evidenceUrl),
      ]);
    case "disputed":
      return mConStr2([
        verdictToData(s.answer),
        addressToData(s.answerer),
        addressToData(s.disputer),
        s.at,
        utf8Hex(s.evidenceUrl),
        s.proposalId,
      ]);
    case "final":
      return mConStr3([
        verdictToData(s.answer),
        utf8Hex(s.evidenceUrl),
        mConStr(RESOLUTIONS.indexOf(s.how), []),
      ]);
  }
}

export const datumToData = (d: AnswerDatum): Data =>
  mConStr0([questionToData(d.question), termsToData(d.terms), stateToData(d.state)]);

// ---------------------------------------------------------------- redeemers

/** Mint redeemer: create a question named after the consumed `seed` input. */
export const askRedeemer = (seed: { txHash: string; outputIndex: number }): Data =>
  mConStr0([mConStr0([seed.txHash, seed.outputIndex])]);

/** Mint redeemer that the policy always refuses: a question's token is never burned. */
export const burnRedeemer = (): Data => mConStr1([]);

export type Action =
  | { kind: "cancelAsk" }
  | { kind: "answer"; answer: Verdict; answerer: string; evidenceUrl: string }
  | { kind: "dispute" }
  | { kind: "finaliseUnchallenged" }
  | { kind: "finaliseByCourt" }
  | { kind: "expire" };

export function actionToData(a: Action): Data {
  switch (a.kind) {
    case "cancelAsk":
      return mConStr0([]);
    case "answer":
      return mConStr1([verdictToData(a.answer), addressToData(a.answerer), utf8Hex(a.evidenceUrl)]);
    case "dispute":
      return mConStr2([]);
    case "finaliseUnchallenged":
      return mConStr3([]);
    case "finaliseByCourt":
      return mConStr(4, []);
    case "expire":
      return mConStr(5, []);
  }
}

// ---------------------------------------------------------------- decoding

export type Json = {
  constructor?: number | bigint;
  fields?: Json[];
  int?: number | bigint;
  bytes?: string;
  list?: Json[];
};

export const idx = (j: Json | undefined): number => {
  const c = j?.constructor;
  if (typeof c !== "number" && typeof c !== "bigint") throw new Error("not a constructor");
  return Number(c);
};
export const field = (j: Json, i: number): Json => {
  const f = j.fields?.[i];
  if (f === undefined) throw new Error(`missing field ${i}`);
  return f;
};
export const int = (j: Json): number => {
  if (j.int === undefined) throw new Error("not an integer");
  return Number(j.int);
};
export const big = (j: Json): bigint => {
  if (j.int === undefined) throw new Error("not an integer");
  return BigInt(j.int);
};
export const bytes = (j: Json): string => {
  if (j.bytes === undefined) throw new Error("not a byte string");
  return j.bytes;
};

/** A Plutus `Address` as bech32, on the network with id `networkId`. */
export function addressFromJson(j: Json, networkId = 0): string {
  const payment = field(j, 0);
  const stake = field(j, 1);
  const paymentHash = bytes(field(payment, 0));
  let stakeHash: string | undefined;
  let stakeIsScript = false;
  if (idx(stake) === 0) {
    const credential = field(field(stake, 0), 0);
    stakeHash = bytes(field(credential, 0));
    stakeIsScript = idx(credential) === 1;
  }
  const obj =
    idx(payment) === 1
      ? scriptAddress(paymentHash, stakeHash, stakeIsScript)
      : pubKeyAddress(paymentHash, stakeHash, stakeIsScript);
  return serializeAddressObj(obj, networkId);
}

export const verdictFromJson = (j: Json): Verdict => {
  const v = VERDICTS[idx(j)];
  if (v === undefined) throw new Error("unknown verdict");
  return v;
};

function termsFromJson(j: Json, networkId: number): Terms {
  return {
    answerWindow: int(field(j, 0)),
    bond: big(field(j, 1)),
    feeBps: int(field(j, 2)),
    feeAddress: addressFromJson(field(j, 3), networkId),
    effectYes: bytes(field(j, 4)),
    effectNo: bytes(field(j, 5)),
    effectVoid: bytes(field(j, 6)),
    maxCourt: int(field(j, 7)),
    sinkAddress: addressFromJson(field(j, 8), networkId),
    maxBetPerBondBps: int(field(j, 9)),
    recordAda: big(field(j, 10)),
  };
}

/** Decode the Terms inside an `AnswerSettings` record (a Settings `current`). */
export function termsFromSettings(current: Json, networkId = 0): Terms {
  return termsFromJson(field(current, 0), networkId);
}

/** Decode the inline datum (CBOR hex) of a question UTxO. */
export function decodeDatum(datumCbor: string, networkId = 0): AnswerDatum {
  const j = deserializeDatum<Json>(datumCbor);
  const q = field(j, 0);
  const s = field(j, 2);
  const question: Question = {
    text: utf8Text(bytes(field(q, 0))),
    source: utf8Text(bytes(field(q, 1))),
    eventTime: int(field(q, 2)),
    voidRule: utf8Text(bytes(field(q, 3))),
    requester: addressFromJson(field(q, 4), networkId),
    reward: big(field(q, 5)),
    answerBy: int(field(q, 6)),
    cancelBy: int(field(q, 7)),
  };
  const terms = termsFromJson(field(j, 1), networkId);
  let state: State;
  switch (idx(s)) {
    case 0:
      state = { kind: "open" };
      break;
    case 1:
      state = {
        kind: "answered",
        answer: verdictFromJson(field(s, 0)),
        answerer: addressFromJson(field(s, 1), networkId),
        at: int(field(s, 2)),
        evidenceUrl: utf8Text(bytes(field(s, 3))),
      };
      break;
    case 2:
      state = {
        kind: "disputed",
        answer: verdictFromJson(field(s, 0)),
        answerer: addressFromJson(field(s, 1), networkId),
        disputer: addressFromJson(field(s, 2), networkId),
        at: int(field(s, 3)),
        evidenceUrl: utf8Text(bytes(field(s, 4))),
        proposalId: bytes(field(s, 5)),
      };
      break;
    case 3: {
      const how = RESOLUTIONS[idx(field(s, 2))];
      if (how === undefined) throw new Error("unknown resolution");
      state = {
        kind: "final",
        answer: verdictFromJson(field(s, 0)),
        evidenceUrl: utf8Text(bytes(field(s, 1))),
        how,
      };
      break;
    }
    default:
      throw new Error("unknown question state");
  }
  return { question, terms, state };
}
