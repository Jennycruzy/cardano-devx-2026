import { addressToData, registerWithdrawalScript } from "@contracts-library/meshjs";
import {
  applyParamsToScript,
  type BuiltTx,
  type Data,
  deserializeAddress,
  deserializeDatum,
  guard,
  mConStr0,
  mConStr1,
  mConStr2,
  mConStr3,
  output,
  referenceInput,
  resolveScriptHash,
  spend,
  type UTxO,
  validity,
  withdrawal,
} from "@meshsdk/core";

import { type Blueprint, findValidator, requireBlueprint } from "./blueprint.js";
import {
  addressFromJson,
  big,
  bytes,
  type Json,
  field,
  idx,
  int,
  type Verdict,
  verdictFromJson,
  verdictToData,
} from "./data.js";
import { build, chainNow, lovelaceOf, nowOf, type Payer, type ProtocolContext, slotStart } from "./context.js";
import {
  findQuestion,
  keyHashOf,
  payerAddress,
  type QuestionUtxo,
  requireQuestion,
} from "./questions.js";
import { addressOf, LANGUAGE_VERSION, outRefData, type Script } from "./scripts.js";

// Bets on a question, and the credential that vouches for one result of a
// question. Both only read the question: they never spend it.
//
// Every builder returns the built, UNSIGNED transaction: `await built.sign()`
// then `await built.submit()`.

/** Smallest stake, in lovelace. */
export const MIN_STAKE = 2_000_000n;

/** The most the fee on a bet can be, in basis points of the pot. */
export const MAX_BET_FEE_BPS = 1_000;

/** A fee below this is not an output of its own, so it is waived. */
export const MIN_BET_FEE = 1_200_000n;

/** The fee on a pot, as the script computes it: a fee below the minimum is waived. */
export const betFeeOf = (pot: bigint, feeBps: number): bigint => {
  const fee = (pot * BigInt(feeBps)) / 10_000n;
  return fee >= MIN_BET_FEE ? fee : 0n;
};

/** Time after the question's latest court before a matched bet can be refunded. */
export const BET_MARGIN_MS = 604_800_000;

// ------------------------------------------------------------------- types

export type Side = Exclude<Verdict, "void">;

export type BetDatum =
  | {
      kind: "offer";
      questionId: string;
      side: Side;
      maker: string;
      stake: bigint;
      /** POSIX ms: the offer can be taken until then. */
      takerBy: number;
    }
  | {
      kind: "matched";
      questionId: string;
      makerSide: Side;
      maker: string;
      taker: string;
      stake: bigint;
      /** POSIX ms: after this a bet whose question has no settled record is refunded. */
      settleBy: number;
    };

export type BetAction = { kind: "take"; taker: string } | { kind: "settle" } | { kind: "cancel" } | { kind: "timeout" };

/** What fixes the bet script: its fee. The answer script comes from the context. */
export type BetTerms = { feeBps: number; feeAddress: string };

/** The bet script of a deployment, with its address and fee. */
export type BetMarket = BetTerms & { script: Script; address: string };

export type BetUtxo = { utxo: UTxO; datum: BetDatum };

// -------------------------------------------------------------------- data

export function betToData(d: BetDatum): Data {
  return d.kind === "offer"
    ? mConStr0([d.questionId, verdictToData(d.side), addressToData(d.maker), d.stake, d.takerBy])
    : mConStr1([
        d.questionId,
        verdictToData(d.makerSide),
        addressToData(d.maker),
        addressToData(d.taker),
        d.stake,
        d.settleBy,
      ]);
}

export function betActionToData(a: BetAction): Data {
  switch (a.kind) {
    case "take":
      return mConStr0([addressToData(a.taker)]);
    case "settle":
      return mConStr1([]);
    case "cancel":
      return mConStr2([]);
    case "timeout":
      return mConStr3([]);
  }
}

export function decodeBet(datumCbor: string, networkId = 0): BetDatum {
  const j = deserializeDatum<Json>(datumCbor);
  if (idx(j) !== 0 && idx(j) !== 1) throw new Error("not a bet datum");
  const side = (x: Json): Side => {
    const v = verdictFromJson(x);
    if (v === "void") throw new Error("a bet side can not be void");
    return v;
  };
  if (idx(j) === 0) {
    return {
      kind: "offer",
      questionId: bytes(field(j, 0)),
      side: side(field(j, 1)),
      maker: addressFromJson(field(j, 2), networkId),
      stake: big(field(j, 3)),
      takerBy: int(field(j, 4)),
    };
  }
  return {
    kind: "matched",
    questionId: bytes(field(j, 0)),
    makerSide: side(field(j, 1)),
    maker: addressFromJson(field(j, 2), networkId),
    taker: addressFromJson(field(j, 3), networkId),
    stake: big(field(j, 4)),
    settleBy: int(field(j, 5)),
  };
}

// ----------------------------------------------------------------- scripts

/** The bet script for the deployment's answer script and a fee. */
export function betMarket(
  ctx: ProtocolContext,
  terms: BetTerms,
  blueprint: Blueprint = requireBlueprint(),
): BetMarket {
  if (terms.feeBps < 0 || terms.feeBps > MAX_BET_FEE_BPS) {
    throw new Error(`the bet fee must be between 0 and ${MAX_BET_FEE_BPS} basis points`);
  }
  const code = applyParamsToScript(findValidator(blueprint, "bet.spend"), [
    ctx.scripts.answer.hash,
    terms.feeBps,
    addressToData(terms.feeAddress),
  ]);
  const script: Script = { code, version: LANGUAGE_VERSION, hash: resolveScriptHash(code, LANGUAGE_VERSION) };
  return { ...terms, script, address: addressOf(script, ctx.networkId) };
}

/** The authority script of one result of one question. */
export function authorityScript(
  answerHash: string,
  questionId: string,
  verdict: Verdict,
  blueprint: Blueprint = requireBlueprint(),
): Script {
  const code = applyParamsToScript(findValidator(blueprint, "authority.withdraw"), [
    answerHash,
    questionId,
    verdictToData(verdict),
  ]);
  return { code, version: LANGUAGE_VERSION, hash: resolveScriptHash(code, LANGUAGE_VERSION) };
}

// -------------------------------------------------------------------- math

/** The fee on a pot: a fee too small to be an output of its own is waived. */
export function betFee(pot: bigint, feeBps: number): bigint {
  const fee = (pot * BigInt(feeBps)) / 10_000n;
  return fee >= MIN_BET_FEE ? fee : 0n;
}

/** What each side is owed when the question settles with `verdict`. */
export function betDues(bet: Extract<BetDatum, { kind: "matched" }>, verdict: Verdict, terms: BetTerms) {
  if (verdict === "void") {
    return [
      { address: bet.maker, lovelace: bet.stake },
      { address: bet.taker, lovelace: bet.stake },
    ];
  }
  const pot = 2n * bet.stake;
  const fee = betFee(pot, terms.feeBps);
  const winner = verdict === bet.makerSide ? bet.maker : bet.taker;
  return [
    { address: winner, lovelace: pot - fee },
    ...(fee > 0n ? [{ address: terms.feeAddress, lovelace: fee }] : []),
  ];
}

/** The time after which a matched bet on `question` can be refunded. */
export const settleByOf = (question: QuestionUtxo["datum"]): number =>
  question.question.answerBy + question.terms.answerWindow + question.terms.maxCourt + BET_MARGIN_MS;

// ----------------------------------------------------------------- finding

export async function findBets(ctx: ProtocolContext, market: BetMarket): Promise<BetUtxo[]> {
  const utxos = await ctx.fetcher.fetchAddressUTxOs(market.address);
  const questions = new Map<string, QuestionUtxo | undefined>();
  const bets: BetUtxo[] = [];
  for (const utxo of utxos) {
    // anyone can send anything to this address: read only what is a real bet
    if (utxo.output.plutusData === undefined) continue;
    if (utxo.output.amount.some((a) => a.unit !== "lovelace")) continue;
    let datum: BetDatum;
    try {
      datum = decodeBet(utxo.output.plutusData, ctx.networkId);
    } catch {
      continue;
    }
    const held = lovelaceOf(utxo);
    if (datum.kind === "offer" ? held !== datum.stake : held !== 2n * datum.stake) continue;
    if (datum.kind === "matched") {
      if (!questions.has(datum.questionId)) questions.set(datum.questionId, await findQuestion(ctx, datum.questionId));
      const q = questions.get(datum.questionId);
      // a matched bet made by a plain payment names a settle time the script would never have written
      if (q !== undefined && datum.settleBy !== settleByOf(q.datum)) continue;
    }
    bets.push({ utxo, datum });
  }
  return bets;
}

/** The bet at `ref`, or an error. */
export async function requireBet(
  ctx: ProtocolContext,
  market: BetMarket,
  ref: { txHash: string; outputIndex: number },
): Promise<BetUtxo> {
  const found = (await findBets(ctx, market)).find(
    (b) => b.utxo.input.txHash === ref.txHash && b.utxo.input.outputIndex === ref.outputIndex,
  );
  if (found === undefined) throw new Error(`no bet at ${ref.txHash}#${ref.outputIndex}`);
  return found;
}

const spendBet = (market: BetMarket, bet: BetUtxo, action: BetAction) =>
  spend.plutus({ utxo: bet.utxo, script: market.script, redeemer: { data: betActionToData(action) } });

/** The payout tag: the bet's own output reference. */
const tagOf = (bet: BetUtxo): Data => outRefData(bet.utxo.input);

const payoutTo = (address: string, lovelace: bigint, tag: Data) =>
  output({ address, value: { lovelace }, datum: { type: "inline", data: tag } });

/** One output per address, so two dues to one address are one payout. */
function payouts(dues: { address: string; lovelace: bigint }[], tag: Data) {
  const total = new Map<string, bigint>();
  for (const d of dues) total.set(d.address, (total.get(d.address) ?? 0n) + d.lovelace);
  return [...total].map(([address, lovelace]) => payoutTo(address, lovelace, tag));
}

const BECH32 = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";

/** The address type (the first four bits of its first byte) of a bech32 address. */
function addressTypeOf(address: string): number {
  const data = address.slice(address.lastIndexOf("1") + 1);
  const first = BECH32.indexOf(data[0] ?? "");
  const second = BECH32.indexOf(data[1] ?? "");
  if (first < 0 || second < 0) throw new Error(`${address} is not a bech32 address`);
  // the first byte is the first five bits plus the next three
  return (first << 3 | second >> 2) >> 4;
}

/** A maker or taker must be paid by a plain output: a key or script payment part, a stake part that is none or inline. */
export function assertPayableAddress(address: string, who: string): void {
  const type = addressTypeOf(address);
  if (type === 4 || type === 5) throw new Error(`the ${who} address has a pointer stake part, which the bet script refuses`);
  if (type > 7) throw new Error(`the ${who} address is not a payment address`);
}

// ------------------------------------------------------------------- offer

/**
 * Offer a bet: lock `stake` at the bet script, naming the question, the side
 * and the last time it can be taken. No script runs here, so everything is
 * checked when it is taken; an offer that can not be taken can only be
 * cancelled by its maker.
 */
export async function offer(
  ctx: ProtocolContext,
  market: BetMarket,
  payer: Payer,
  input: { questionId: string; side: Side; stake: bigint; takerBy: number },
): Promise<BuiltTx> {
  const q = await requireQuestion(ctx, input.questionId);
  if (q.datum.state.kind === "final") throw new Error("the question is already settled");
  if (input.stake < MIN_STAKE) throw new Error(`the stake must be at least ${MIN_STAKE} lovelace`);
  const lead = ctx.timing.takeLeadMs;
  if (lead > 0 && input.takerBy > q.datum.question.eventTime - lead) {
    throw new Error(`offers must close at least ${lead / 60_000} minutes before the event time, so nobody can take one once the result is nearly known`);
  }
  // an offer that could never be taken would only tie the stake up until it is cancelled
  if (input.takerBy <= (await nowOf(ctx))) throw new Error("the offer would already be out of time: takerBy is not in the future");
  if (q.datum.terms.maxCourt > BET_MARGIN_MS) {
    throw new Error(`the question's court can last ${q.datum.terms.maxCourt} ms, longer than the ${BET_MARGIN_MS} ms a bet allows; it can never be taken`);
  }
  const cap = (q.datum.terms.bond * BigInt(q.datum.terms.maxBetPerBondBps)) / 10_000n;
  if (input.stake > cap) throw new Error(`the stake is over the cap of ${cap} lovelace (a share of the bond)`);
  const maker = await payerAddress(ctx, payer);
  assertPayableAddress(maker, "maker");
  const datum: BetDatum = {
    kind: "offer",
    questionId: input.questionId,
    side: input.side,
    maker,
    stake: input.stake,
    takerBy: input.takerBy,
  };
  return build(
    ctx,
    [
      output({
        label: "offer",
        address: market.address,
        value: { lovelace: input.stake },
        datum: { type: "inline", data: betToData(datum) },
      }),
    ],
    payer,
  );
}

// -------------------------------------------------------------------- take

/**
 * Take an offer: add an equal stake. The question is read, not spent, and the
 * bet is matched at the same address with both stakes and the time after
 * which it can be refunded.
 */
export async function take(
  ctx: ProtocolContext,
  market: BetMarket,
  payer: Payer,
  bet: BetUtxo,
  input: { taker?: string; now?: number } = {},
): Promise<{ built: BuiltTx; matched: Extract<BetDatum, { kind: "matched" }> }> {
  const offered = bet.datum;
  if (offered.kind !== "offer") throw new Error("only an offer can be taken");
  const q = await requireQuestion(ctx, offered.questionId);
  if (q.datum.state.kind === "final") throw new Error("the question is already settled, so the bet can not be taken");
  if (q.datum.state.kind !== "open") throw new Error("the question already has an answer, so the offer can not be taken");
  if (lovelaceOf(bet.utxo) !== offered.stake) {
    throw new Error(`the offer holds ${lovelaceOf(bet.utxo)} lovelace, not its stake of ${offered.stake}`);
  }
  const taker = input.taker ?? (await payerAddress(ctx, payer));
  assertPayableAddress(taker, "taker");
  const matched: Extract<BetDatum, { kind: "matched" }> = {
    kind: "matched",
    questionId: offered.questionId,
    makerSide: offered.side,
    maker: offered.maker,
    taker,
    stake: offered.stake,
    settleBy: settleByOf(q.datum),
  };
  const now = input.now ?? (await nowOf(ctx));
  if (now >= offered.takerBy) throw new Error("the offer is out of time");
  // an offer can only be taken before the event, so nobody bets on a result that is already known
  if (now >= q.datum.question.eventTime) throw new Error("the event time has passed, so the offer can not be taken");
  const cancelBy = q.datum.question.cancelBy;
  let from = slotStart(ctx.builder, cancelBy);
  if (from < cancelBy) from = ctx.builder.timeAt(ctx.builder.slotAt(cancelBy) + 1);
  if (now < from) throw new Error("bets on this question open at its cancel time, when it can no longer be taken back");
  const until = Math.min(offered.takerBy, q.datum.question.eventTime, now + ctx.timing.takeTtlMs);
  const built = await build(
    ctx,
    [
      spendBet(market, bet, { kind: "take", taker }),
      referenceInput({ utxo: q.utxo }),
      output({
        label: "matched",
        address: market.address,
        value: { lovelace: 2n * offered.stake },
        datum: { type: "inline", data: betToData(matched) },
      }),
      validity({ from, until }),
    ],
    payer,
  );
  return { built, matched };
}

// ------------------------------------------------------------------ settle

/**
 * Pay a matched bet from the settled question: the winner gets both stakes
 * less the fee, and a void question refunds each side in full. Anyone can
 * submit it.
 */
export async function settle(
  ctx: ProtocolContext,
  market: BetMarket,
  payer: Payer,
  bet: BetUtxo,
): Promise<{ built: BuiltTx; verdict: Verdict }> {
  const matched = bet.datum;
  if (matched.kind !== "matched") throw new Error("only a matched bet can be settled");
  const q = await requireQuestion(ctx, matched.questionId);
  if (q.datum.state.kind !== "final") throw new Error("the question is not settled yet");
  const verdict = q.datum.state.answer;
  const built = await build(
    ctx,
    [
      spendBet(market, bet, { kind: "settle" }),
      referenceInput({ utxo: q.utxo }),
      ...payouts(betDues(matched, verdict, market), tagOf(bet)),
    ],
    payer,
  );
  return { built, verdict };
}

// ------------------------------------------------------------------ cancel

/** The maker takes an offer back, before it is taken. The maker must sign. */
export async function cancelBet(ctx: ProtocolContext, market: BetMarket, payer: Payer, bet: BetUtxo): Promise<BuiltTx> {
  const offered = bet.datum;
  if (offered.kind !== "offer") throw new Error("only an unmatched offer can be cancelled");
  if (deserializeAddress(offered.maker).scriptHash) {
    throw new Error(
      "the maker is a script: it must cancel with a transaction that also withdraws zero from its own credential; this builder signs for key makers only",
    );
  }
  return build(
    ctx,
    [
      spendBet(market, bet, { kind: "cancel" }),
      guard.pubKey({ keyHash: keyHashOf(offered.maker) }),
      payoutTo(offered.maker, lovelaceOf(bet.utxo), tagOf(bet)),
    ],
    payer,
  );
}

// ----------------------------------------------------------------- timeout

/**
 * Refund both sides of a matched bet whose question never got a settled
 * record, once its `settleBy` has passed. When the question has a record the
 * transaction carries it, and the script refuses: a bet is settled, not
 * refunded, once the answer exists.
 */
export async function timeoutBet(
  ctx: ProtocolContext,
  market: BetMarket,
  payer: Payer,
  bet: BetUtxo,
): Promise<BuiltTx> {
  const matched = bet.datum;
  if (matched.kind !== "matched") throw new Error("only a matched bet can time out");
  const q = await findQuestion(ctx, matched.questionId);
  if (q === undefined) throw new Error("the question of this bet can not be found, so it can not be shown for a refund");
  let from = slotStart(ctx.builder, matched.settleBy);
  if (from < matched.settleBy) from = ctx.builder.timeAt(ctx.builder.slotAt(matched.settleBy) + 1);
  return build(
    ctx,
    [
      spendBet(market, bet, { kind: "timeout" }),
      referenceInput({ utxo: q.utxo }),
      ...payouts(betDues(matched, "void", market), tagOf(bet)),
      validity({ from }),
    ],
    payer,
  );
}

// ---------------------------------------------------------------- authority

/** The three authority scripts of a question, one per result. */
export function authorityScripts(
  ctx: ProtocolContext,
  questionId: string,
  blueprint: Blueprint = requireBlueprint(),
): Record<Verdict, Script> {
  const h = ctx.scripts.answer.hash;
  return {
    yes: authorityScript(h, questionId, "yes", blueprint),
    no: authorityScript(h, questionId, "no", blueprint),
    void: authorityScript(h, questionId, "void", blueprint),
  };
}

/**
 * Register the authority credentials of a question (one per result), the
 * step a withdraw-0 script needs once before it can run.
 */
export function registerAuthority(
  ctx: ProtocolContext,
  payer: Payer,
  questionId: string,
  verdicts: Verdict[] = ["yes", "no", "void"],
): Promise<BuiltTx> {
  const scripts = authorityScripts(ctx, questionId);
  return build(ctx, verdicts.map((v) => registerWithdrawalScript(scripts[v])), payer);
}

/**
 * Withdraw zero from the authority of `verdict`, carrying the question as a
 * reference input. The transaction is valid only if the question is settled
 * with exactly `verdict`. A market that names this credential as its
 * resolver for an outcome gets the same check.
 */
export async function vouch(
  ctx: ProtocolContext,
  payer: Payer,
  questionId: string,
  verdict: Verdict,
): Promise<BuiltTx> {
  const q = await requireQuestion(ctx, questionId);
  const authority = authorityScripts(ctx, questionId)[verdict];
  return build(
    ctx,
    [
      referenceInput({ utxo: q.utxo }),
      withdrawal.plutus({ script: authority, redeemer: { data: mConStr0([]) }, amount: 0n }),
    ],
    payer,
  );
}

