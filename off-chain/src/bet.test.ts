import { mConStr, pubKeyAddress, serializeAddressObj, serializeData, type UTxO } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { assertPayableAddress, betMarket, betToData, findBets } from "./bet.js";
import { PUBLIC_TIMING, protocolContext } from "./context.js";
import { deriveScripts, type ProtocolParams } from "./scripts.js";

const params: ProtocolParams = {
  settingsSeed: { txHash: "01".repeat(32), outputIndex: 0 },
  settingsAuthKeyHash: "02".repeat(28),
  settingsApplyDelay: 86_400_000,
  courtSeed: { txHash: "03".repeat(32), outputIndex: 1 },
  courtToken: { policyId: "04".repeat(28), name: "636f75727400" },
  courtThresholds: { create: 100n, cosign: 50n, accept: 100n, vote: 50n, execute: 150n },
  courtTimings: { draftLength: 10_000, votingLength: 10_000, tallyLength: 10_000 },
};
const scripts = deriveScripts(params);
const address = (n: string) => serializeAddressObj(pubKeyAddress(n.repeat(28)), 0);
const maker = address("0a");
const feeAddress = address("0b");
const stake = 5_000_000n;

const withValue = (datum: string | undefined, lovelace: bigint, units: string[] = []): UTxO => ({
  input: { txHash: "ab".repeat(32), outputIndex: Math.floor(Math.random() * 10_000) },
  output: {
    address: "",
    amount: [{ unit: "lovelace", quantity: lovelace.toString() }, ...units.map((unit) => ({ unit, quantity: "1" }))],
    ...(datum !== undefined && { plutusData: datum }),
  },
});

describe("listing bets", () => {
  const ctxFor = (utxos: UTxO[]) =>
    protocolContext({
      timing: PUBLIC_TIMING,
      builder: undefined as never,
      fetcher: { fetchAddressUTxOs: async () => utxos } as never,
      networkId: 0,
      params,
      scripts,
    });
  const market = betMarket(ctxFor([]), { feeBps: 200, feeAddress });
  const offerDatum = (side: "yes" | "no" | "void", questionId = "aa") =>
    serializeData(betToData({ kind: "offer", questionId, side: side as "yes", maker, stake, takerBy: 1_900_000_000_000 }));

  it("lists a real offer and skips every kind of junk beside it", async () => {
    const real = withValue(offerDatum("yes"), stake);
    const found = await findBets(
      ctxFor([
        withValue("182a", 1_500_000n), // the number 42
        withValue("zz", 1_500_000n), // not cbor
        withValue(undefined, 1_500_000n), // no datum
        withValue(serializeData(mConStr(2, [])), 1_500_000n), // another constructor
        withValue(offerDatum("void"), stake), // a side that can not exist
        withValue(offerDatum("yes"), stake + 1n), // a value that is not the stake
        withValue(offerDatum("yes"), stake, ["cc".repeat(28) + "01"]), // a token on top
        real,
      ]),
      market,
    );
    expect(found.map((b) => b.utxo)).toEqual([real]);
  });
});

describe("maker and taker addresses", () => {
  it("accepts a base address", () => {
    expect(() =>
      assertPayableAddress("addr1qx2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer3n0d3vllmyqwsx5wktcd8cc3sq835lu7drv2xwl2wywfgse35a3x", "maker"),
    ).not.toThrow();
  });

  it("refuses a pointer address", () => {
    expect(() => assertPayableAddress("addr1gx2fxv2umyhttkxyxp8x0dlpdt3k6cwng5pxj3jhsydzer5pnz75xxcrzqf96k", "maker")).toThrow(
      /pointer/,
    );
  });
});
