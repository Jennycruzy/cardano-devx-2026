import { stakePositionDatumToData } from "@contracts-library/meshjs";
import { type UTxO, serializeData } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { PUBLIC_TIMING, protocolContext } from "./context.js";
import { findPositions, findVotes, listPolls, proposalAddress, stakeAddress, voteAddress } from "./dao.js";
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
const owner = "0a".repeat(28);

const utxo = (address: string, plutusData: string | undefined, units: string[] = []): UTxO => ({
  input: { txHash: "ab".repeat(32), outputIndex: Math.floor(Math.random() * 1000) },
  output: {
    address,
    amount: [{ unit: "lovelace", quantity: "2000000" }, ...units.map((unit) => ({ unit, quantity: "1" }))],
    ...(plutusData !== undefined && { plutusData }),
  },
});

const ctxWith = (at: Record<string, UTxO[]>) =>
  protocolContext({
    timing: PUBLIC_TIMING,
    builder: undefined as never,
    fetcher: { fetchAddressUTxOs: async (address: string) => at[address] ?? [] } as never,
    networkId: 0,
    params,
    scripts,
  });

const stakeDatum = serializeData(
  stakePositionDatumToData({ owner: { kind: "key", hash: owner }, delegatee: null, locks: [] }),
);

describe("reading the court's outputs", () => {
  it("skips junk sent to the stake address and keeps the real position", async () => {
    const ctx = ctxWith({});
    const address = stakeAddress(ctx);
    const real = utxo(address, stakeDatum, [scripts.stake.hash + "aa"]);
    const found = await findPositions(
      ctxWith({
        [address]: [
          utxo(address, "d87980"), // a datum that is not a position
          utxo(address, "zz"), // not even cbor
          utxo(address, undefined),
          utxo(address, stakeDatum), // a perfect datum with no stake NFT
          real,
        ],
      }),
      owner,
    );
    expect(found.map((p) => p.utxo)).toEqual([real]);
  });

  it("skips junk sent to the vote address", async () => {
    const ctx = ctxWith({});
    const address = voteAddress(ctx);
    const found = await findVotes(ctxWith({ [address]: [utxo(address, "d87980"), utxo(address, "zz"), utxo(address, stakeDatum)] }), "aa");
    expect(found).toEqual([]);
  });

  it("skips junk sent to the proposal address", async () => {
    const ctx = ctxWith({});
    const address = proposalAddress(ctx);
    const unit = scripts.proposal.hash + "aa";
    const found = await listPolls(
      ctxWith({ [address]: [utxo(address, "d87980"), utxo(address, "d87980", [unit]), utxo(address, "zz", [unit]), utxo(address, "d87980")] }),
    );
    expect(found).toEqual([]);
  });
});
