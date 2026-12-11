import { pubKeyAddress, scriptAddress, serializeAddressObj, serializeData } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { type AnswerDatum, datumToData, decodeDatum, type State } from "./data.js";

// The datum is what the validators read back, so what is written must read
// back as written, whatever the state, for key and script addresses alike.

const key = serializeAddressObj(pubKeyAddress("11".repeat(28), "22".repeat(28)), 0);
const script = serializeAddressObj(scriptAddress("33".repeat(28)), 0);
const enterprise = serializeAddressObj(pubKeyAddress("44".repeat(28)), 0);

const base: Omit<AnswerDatum, "state"> = {
  question: {
    text: "Did the test run?",
    source: "the test log",
    eventTime: 1_700_000_000_000,
    voidRule: "void if the log is missing",
    requester: key,
    reward: 100_000_000n,
    answerBy: 1_700_003_600_000,
    cancelBy: 1_700_000_000_000,
  },
  terms: {
    answerWindow: 30_000,
    bond: 5_000_000n,
    feeBps: 200,
    feeAddress: enterprise,
    effectYes: "aa".repeat(28),
    effectNo: "bb".repeat(28),
    effectVoid: "cc".repeat(28),
    maxCourt: 40_000,
    sinkAddress: script,
    maxBetPerBondBps: 5_000,
    recordAda: 6_000_000n,
  },
};

const states: State[] = [
  { kind: "open" },
  { kind: "answered", answer: "yes", answerer: key, at: 1_700_000_100_000, evidenceUrl: "https://example.org/e" },
  {
    kind: "disputed",
    answer: "no",
    answerer: key,
    disputer: enterprise,
    at: 1_700_000_100_000,
    evidenceUrl: "",
    proposalId: "dd".repeat(32),
  },
  { kind: "final", answer: "void", evidenceUrl: "https://example.org/e", how: "court" },
  { kind: "final", answer: "yes", evidenceUrl: "", how: "unchallenged" },
  { kind: "final", answer: "void", evidenceUrl: "", how: "expired" },
];

describe("question datum", () => {
  it.each(states.map((s) => [s.kind === "final" ? `final (${s.how})` : s.kind, s] as const))(
    "%s reads back as written",
    (_name, state) => {
      const datum: AnswerDatum = { ...base, state };
      expect(decodeDatum(serializeData(datumToData(datum)), 0)).toEqual(datum);
    },
  );
});
