import {
  addressToData,
  claimParts,
  lockParts,
  vestingScript,
  vestingScriptAddress,
  type VestingDatum,
} from "@contracts-library/meshjs";
import {
  applyParamsToScript,
  type BuiltTx,
  type Data,
  deserializeDatum,
  mConStr0,
  mConStr1,
  output,
  referenceInput,
  resolveScriptHash,
  spend,
  type UTxO,
  validity,
} from "@meshsdk/core";

import { authorityScript, assertPayableAddress, type Side } from "./bet.js";
import { type Blueprint, findValidator, requireBlueprint } from "./blueprint.js";
import { build, lovelaceOf, nowOf, type Payer, type ProtocolContext, slotStart } from "./context.js";
import { addressFromJson, big, bytes, field, idx, int, type Json, type Verdict, verdictFromJson, verdictToData } from "./data.js";
import { payerAddress, requireQuestion, findQuestion, keyHashOf } from "./questions.js";
import { addressOf, LANGUAGE_VERSION, outRefData, type Script } from "./scripts.js";

// Contracts other than the bet that act on a settled question. Both only read
// the question: they never spend it.
//
//  - A vesting vault of the contracts library whose beneficiary is the
//    authority script of one result of one question. The library contract is
//    used as published; the authority is its pluggable authorization.
//  - A price-protection vault: funds paid to one party on one result of a
//    question, and to the funder on any other result.

// ----------------------------------------------------- library vesting vault

/** A vesting vault that releases to whoever shows the question settled with `verdict`. */
export type GatedVault = {
  /** The question the release depends on. */
  questionId: string;
  /** The result that releases the funds. */
  verdict: Verdict;
  /** Who can take the funds back after `recoveryTime`, and signs the recovery. */
  locker: string;
  lovelace: bigint;
  startTime: number;
  endTime: number;
  recoveryTime: number;
};

/** The library's own datum for a gated vault: the beneficiary is the authority script. */
export function gatedDatum(ctx: ProtocolContext, v: GatedVault, blueprint: Blueprint = requireBlueprint()): VestingDatum {
  return {
    beneficiary: { kind: "script", hash: authorityScript(ctx.scripts.answer.hash, v.questionId, v.verdict, blueprint).hash },
    locker: { kind: "key", hash: keyHashOf(v.locker) },
    vesting: [{ policyId: "", assetName: "", total: v.lovelace }],
    startTime: v.startTime,
    endTime: v.endTime,
    recoveryTime: v.recoveryTime,
  };
}

/** Where the library's vesting contract sits on this network. */
export const vestingAddress = (ctx: ProtocolContext) => vestingScriptAddress(ctx.networkId);

/** Lock `lovelace` in the library's vesting contract, released only by the authority of `verdict`. */
export function lockGated(ctx: ProtocolContext, payer: Payer, v: GatedVault): Promise<BuiltTx> {
  return build(ctx, lockParts({ datum: gatedDatum(ctx, v), networkId: ctx.networkId }), payer);
}

/** Decode the library's vesting datum of a UTxO. */
export function decodeVesting(datumCbor: string): VestingDatum {
  const j = deserializeDatum<Json>(datumCbor);
  const credential = (x: Json) => ({ kind: idx(x) === 0 ? ("key" as const) : ("script" as const), hash: bytes(field(x, 0)) });
  const list = field(j, 2).list ?? [];
  return {
    beneficiary: credential(field(j, 0)),
    locker: credential(field(j, 1)),
    vesting: list.map((a) => ({ policyId: bytes(field(a, 0)), assetName: bytes(field(a, 1)), total: big(field(a, 2)) })),
    startTime: int(field(j, 3)),
    endTime: int(field(j, 4)),
    recoveryTime: int(field(j, 5)),
  };
}

export type GatedUtxo = { utxo: UTxO; datum: VestingDatum };

/** The vesting vaults at the library's address whose beneficiary is `authorityHash`. */
export async function findGated(ctx: ProtocolContext, authorityHash: string): Promise<GatedUtxo[]> {
  const utxos = await ctx.fetcher.fetchAddressUTxOs(vestingAddress(ctx));
  const found: GatedUtxo[] = [];
  for (const utxo of utxos) {
    if (utxo.output.plutusData === undefined) continue;
    try {
      const datum = decodeVesting(utxo.output.plutusData);
      if (datum.beneficiary.kind === "script" && datum.beneficiary.hash === authorityHash) found.push({ utxo, datum });
    } catch {
      continue;
    }
  }
  return found;
}

/**
 * Take the funds of a gated vault: the transaction carries the settled
 * question as a reference input and withdraws zero from the authority of
 * `verdict`. It is valid only if the question is settled with exactly that
 * result. Anyone can build it, and the funds go to the payer.
 */
export async function claimGated(
  ctx: ProtocolContext,
  payer: Payer,
  vault: GatedUtxo,
  questionId: string,
  verdict: Verdict,
  validFrom: number,
): Promise<BuiltTx> {
  const q = await requireQuestion(ctx, questionId);
  const authority = authorityScript(ctx.scripts.answer.hash, questionId, verdict);
  return build(
    ctx,
    [
      referenceInput({ utxo: q.utxo }),
      ...claimParts({
        vestingUtxo: vault.utxo,
        datum: vault.datum,
        validFrom,
        authorizer: { scriptCbor: authority.code, redeemer: mConStr0([]) },
      }),
    ],
    payer,
  );
}

export { vestingScript };

// ------------------------------------------------------------- price protection

/** Funds locked against the result of a question. */
export type ProtectionDatum = {
  questionId: string;
  /** Takes the funds back on any other result, and after the deadline when the question never settles. */
  funder: string;
  /** Is paid when the question settles with `paysOn`. */
  beneficiary: string;
  paysOn: Side;
  /** POSIX ms. */
  deadline: number;
};

export type ProtectionAction = "settle" | "expire";

export type ProtectionMarket = { script: Script; address: string };

export type ProtectionUtxo = { utxo: UTxO; datum: ProtectionDatum };

export function protectionToData(d: ProtectionDatum): Data {
  return mConStr0([d.questionId, addressToData(d.funder), addressToData(d.beneficiary), verdictToData(d.paysOn), d.deadline]);
}

export const protectionActionToData = (a: ProtectionAction): Data => (a === "settle" ? mConStr0([]) : mConStr1([]));

export function decodeProtection(datumCbor: string, networkId = 0): ProtectionDatum {
  const j = deserializeDatum<Json>(datumCbor);
  if (idx(j) !== 0) throw new Error("not a protection datum");
  const side = verdictFromJson(field(j, 3));
  if (side === "void") throw new Error("a protection vault can not wait for void");
  return {
    questionId: bytes(field(j, 0)),
    funder: addressFromJson(field(j, 1), networkId),
    beneficiary: addressFromJson(field(j, 2), networkId),
    paysOn: side,
    deadline: int(field(j, 4)),
  };
}

/** The protection script for the deployment's answer script. */
export function protectionMarket(ctx: ProtocolContext, blueprint: Blueprint = requireBlueprint()): ProtectionMarket {
  const code = applyParamsToScript(findValidator(blueprint, "protection.spend"), [ctx.scripts.answer.hash]);
  const script: Script = { code, version: LANGUAGE_VERSION, hash: resolveScriptHash(code, LANGUAGE_VERSION) };
  return { script, address: addressOf(script, ctx.networkId) };
}

/** Time after the question's own expiry before a refund is allowed, so a verdict counted at the very end can still be recorded (one day). */
export const PROTECTION_MARGIN_MS = 86_400_000;

/** A vault can be refunded only after this time, for lack of a settled record. */
export const protectionOver = (q: { question: { answerBy: number }; terms: { answerWindow: number; maxCourt: number } }): number =>
  q.question.answerBy + q.terms.answerWindow + 2 * q.terms.maxCourt + PROTECTION_MARGIN_MS;

/**
 * Lock `lovelace` against a question. No script runs here, so the builder
 * refuses what the script could never pay.
 */
export async function lockProtection(
  ctx: ProtocolContext,
  market: ProtectionMarket,
  payer: Payer,
  input: { questionId: string; beneficiary: string; paysOn: Side; lovelace: bigint; deadline?: number },
): Promise<{ built: BuiltTx; datum: ProtectionDatum }> {
  const q = await requireQuestion(ctx, input.questionId);
  if (q.datum.state.kind === "final") throw new Error("the question is already settled");
  if (input.lovelace < 2_000_000n) throw new Error("lock at least 2 ada, so every payout is a valid output");
  const funder = await payerAddress(ctx, payer);
  assertPayableAddress(funder, "funder");
  assertPayableAddress(input.beneficiary, "beneficiary");
  const deadline = input.deadline ?? protectionOver(q.datum) + 1;
  if (deadline <= protectionOver(q.datum)) throw new Error("the deadline is before the question's court has had time to record its verdict, so a refund would not be allowed");
  const datum: ProtectionDatum = { questionId: input.questionId, funder, beneficiary: input.beneficiary, paysOn: input.paysOn, deadline };
  const built = await build(
    ctx,
    [
      output({
        label: "protection",
        address: market.address,
        value: { lovelace: input.lovelace },
        datum: { type: "inline", data: protectionToData(datum) },
      }),
    ],
    payer,
  );
  return { built, datum };
}

export async function findProtections(ctx: ProtocolContext, market: ProtectionMarket): Promise<ProtectionUtxo[]> {
  const utxos = await ctx.fetcher.fetchAddressUTxOs(market.address);
  const found: ProtectionUtxo[] = [];
  for (const utxo of utxos) {
    if (utxo.output.plutusData === undefined) continue;
    try {
      found.push({ utxo, datum: decodeProtection(utxo.output.plutusData, ctx.networkId) });
    } catch {
      continue;
    }
  }
  return found;
}

const spendVault = (market: ProtectionMarket, vault: ProtectionUtxo, action: ProtectionAction) =>
  spend.plutus({ utxo: vault.utxo, script: market.script, redeemer: { data: protectionActionToData(action) } });

const payoutTo = (address: string, lovelace: bigint, vault: ProtectionUtxo) =>
  output({ address, value: { lovelace }, datum: { type: "inline", data: outRefData(vault.utxo.input) } });

/** Who a settled question pays: the beneficiary on `paysOn`, the funder on any other result. */
export const protectionDue = (datum: ProtectionDatum, verdict: Verdict): string =>
  verdict === datum.paysOn ? datum.beneficiary : datum.funder;

/** Pay the vault from the settled question. Anyone can submit it. */
export async function settleProtection(
  ctx: ProtocolContext,
  market: ProtectionMarket,
  payer: Payer,
  vault: ProtectionUtxo,
): Promise<{ built: BuiltTx; verdict: Verdict; paidTo: string }> {
  const q = await requireQuestion(ctx, vault.datum.questionId);
  if (q.datum.state.kind !== "final") throw new Error("the question is not settled yet");
  const verdict = q.datum.state.answer;
  const paidTo = protectionDue(vault.datum, verdict);
  const built = await build(
    ctx,
    [spendVault(market, vault, "settle"), referenceInput({ utxo: q.utxo }), payoutTo(paidTo, lovelaceOf(vault.utxo), vault)],
    payer,
  );
  return { built, verdict, paidTo };
}

/** Refund the funder of a vault whose question never settled, after its deadline. */
export async function expireProtection(
  ctx: ProtocolContext,
  market: ProtectionMarket,
  payer: Payer,
  vault: ProtectionUtxo,
): Promise<BuiltTx> {
  const q = await findQuestion(ctx, vault.datum.questionId);
  if (q === undefined) throw new Error("the question of this vault can not be found, so it can not be shown for a refund");
  const after = Math.max(vault.datum.deadline, protectionOver(q.datum) + 1);
  let from = slotStart(ctx.builder, after);
  if (from < after) from = ctx.builder.timeAt(ctx.builder.slotAt(after) + 1);
  if ((await nowOf(ctx)) < from) throw new Error("the deadline has not passed");
  return build(
    ctx,
    [
      spendVault(market, vault, "expire"),
      referenceInput({ utxo: q.utxo }),
      payoutTo(vault.datum.funder, lovelaceOf(vault.utxo), vault),
      validity({ from }),
    ],
    payer,
  );
}
