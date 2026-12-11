import { nftNameFromRef } from "@contracts-library/meshjs";
import {
  type Asset,
  type BuiltTx,
  deserializeAddress,
  guard,
  mint,
  output,
  referenceInput,
  spend,
  type UTxO,
  validity,
} from "@meshsdk/core";

import {
  type Action,
  actionToData,
  askRedeemer,
  type AnswerDatum,
  burnRedeemer,
  datumToData,
  decodeDatum,
  type Question,
  type State,
  type Verdict,
} from "./data.js";
import {
  build,
  nowOf,
  type Payer,
  type ProtocolContext,
  slotStart,
} from "./context.js";
import { fetchSettings, type SettingsState } from "./settings.js";
import { addressOf, assertTermsNameOurEffects } from "./scripts.js";

// One builder per action on a question: ask, cancelAsk, answer,
// finaliseUnchallenged. The court's actions (dispute, finaliseByCourt, expire)
// are in ./court.ts.
//
// Every builder returns the built, UNSIGNED transaction: `await built.sign()`
// then `await built.submit()`.

/** The address every question lives at. */
export const answerAddress = (ctx: ProtocolContext) => addressOf(ctx.scripts.answer, ctx.networkId);

/** The unit (policy id + hex name) of the token that identifies a question. */
export const questionUnit = (ctx: ProtocolContext, id: string) => ctx.scripts.answer.hash + id;

export type QuestionUtxo = { utxo: UTxO; datum: AnswerDatum; id: string };

/** The UTxO holding question `id`, with its datum. */
export async function findQuestion(
  ctx: ProtocolContext,
  id: string,
): Promise<QuestionUtxo | undefined> {
  const utxos = await ctx.fetcher.fetchAddressUTxOs(answerAddress(ctx), questionUnit(ctx, id));
  const utxo = utxos.find((u) => u.output.plutusData !== undefined);
  if (utxo === undefined) return undefined;
  return { utxo, id, datum: decodeDatum(utxo.output.plutusData!, ctx.networkId) };
}

/** Like `findQuestion`, but throws when there is no such question. */
export async function requireQuestion(ctx: ProtocolContext, id: string): Promise<QuestionUtxo> {
  const found = await findQuestion(ctx, id);
  if (found === undefined) throw new Error(`question ${id} not found`);
  return found;
}

/** Every question UTxO at the answer address, with its datum. */
export async function listQuestions(ctx: ProtocolContext): Promise<QuestionUtxo[]> {
  const utxos = await ctx.fetcher.fetchAddressUTxOs(answerAddress(ctx));
  const prefix = ctx.scripts.answer.hash;
  return utxos.flatMap((utxo) => {
    const unit = utxo.output.amount.find((a) => a.unit.startsWith(prefix))?.unit;
    if (unit === undefined || utxo.output.plutusData === undefined) return [];
    return [
      {
        utxo,
        id: unit.slice(prefix.length),
        datum: decodeDatum(utxo.output.plutusData, ctx.networkId),
      },
    ];
  });
}

/** `amount` plus `lovelace`. */
export function addLovelace(amount: Asset[], lovelace: bigint): Asset[] {
  return amount.map((a) =>
    a.unit === "lovelace" ? { unit: a.unit, quantity: (BigInt(a.quantity) + lovelace).toString() } : a,
  );
}

/** Lovelace owed to the fee address out of `reward`. */
export const feeOf = (reward: bigint, feeBps: number): bigint => (reward * BigInt(feeBps)) / 10_000n;

/** The address that pays and gets the change. */
export async function payerAddress(ctx: ProtocolContext, payer: Payer): Promise<string> {
  return (await ctx.builder.readPayer(payer)).changeAddress;
}

/** The payment key hash behind an address. */
export function keyHashOf(address: string): string {
  const { pubKeyHash } = deserializeAddress(address);
  if (!pubKeyHash) throw new Error(`${address} has no payment key`);
  return pubKeyHash;
}

/** The continuation output of a question: same address, new value and state. */
export function questionOutput(
  ctx: ProtocolContext,
  datum: AnswerDatum,
  state: State,
  value: Asset[],
) {
  return output({
    label: "question",
    address: answerAddress(ctx),
    value,
    datum: { type: "inline", data: datumToData({ ...datum, state }) },
  });
}

/**
 * The least an output carrying a tag can hold: below the ledger's minimum the
 * transaction would be refused. The protocol asks for payouts of "at least"
 * what is owed, so a smaller due is topped up by whoever builds the transaction.
 */
export const MIN_PAYOUT = 1_300_000n;

/** A payout, tagged with the question token's name so two questions never share one. */
export function payout(address: string, lovelace: bigint, id: string) {
  const held = lovelace < MIN_PAYOUT ? MIN_PAYOUT : lovelace;
  return output({ address, value: { lovelace: held }, datum: { type: "inline", data: id } });
}

/** The question record that stays at the script once settled. */
export function recordOutput(ctx: ProtocolContext, q: QuestionUtxo, state: State) {
  return questionOutput(ctx, q.datum, state, [
    { unit: "lovelace", quantity: q.datum.terms.recordAda.toString() },
    { unit: questionUnit(ctx, q.id), quantity: "1" },
  ]);
}

export const spendQuestion = (ctx: ProtocolContext, q: QuestionUtxo, action: Action) =>
  spend.plutus({
    utxo: q.utxo,
    script: ctx.scripts.answer,
    redeemer: { data: actionToData(action) },
  });

// ------------------------------------------------------------------- ask

/**
 * Ask a question: mint its token and lock the reward and the record's
 * lovelace at the answer script, under the terms Settings holds right now.
 * Returns the question's id (its token name), and the terms Settings will
 * switch to when a proposal is waiting to apply (`pending`), so a caller can
 * show them before the question is asked.
 */
export async function ask(
  ctx: ProtocolContext,
  payer: Payer,
  question: Question,
  seed?: { txHash: string; outputIndex: number },
): Promise<{ built: BuiltTx; id: string; pending: SettingsState["pending"] }> {
  if (question.cancelBy > question.eventTime || question.cancelBy < 0) {
    throw new Error("cancelBy must be at or before the event time");
  }
  const settings = await fetchSettings(ctx);
  const terms = settings.state.terms;
  assertTermsNameOurEffects(terms, ctx.scripts);
  const seedUtxo =
    seed ??
    (await ctx.builder.readPayer(payer)).utxos.find((u) => Object.keys(u.value).length === 1);
  if (seedUtxo === undefined) throw new Error("the payer has no plain-lovelace output to seed the question");
  const id = nftNameFromRef({ txHash: seedUtxo.txHash, outputIndex: seedUtxo.outputIndex });
  const unit = questionUnit(ctx, id);
  const datum: AnswerDatum = { question, terms, state: { kind: "open" } };
  const parts = [
    spend.pubKey({ utxo: seedUtxo }),
    mint.plutus({
      script: ctx.scripts.answer,
      redeemer: { data: askRedeemer(seedUtxo) },
      assets: { [id]: 1n },
    }),
    referenceInput({ utxo: settings.utxo }),
    output({
      label: "question",
      address: answerAddress(ctx),
      value: { lovelace: question.reward + terms.recordAda, [unit]: 1n },
      datum: { type: "inline", data: datumToData(datum) },
    }),
  ];
  return { built: await build(ctx, parts, payer), id, pending: settings.state.pending };
}

// ------------------------------------------------------------- cancel ask

/**
 * Take an unanswered question back: before its cancel time, or after the last
 * moment to answer. The reward returns to the requester, who must sign. The
 * question stays as a settled void record, so bets that rely on it settle as
 * refunds at once.
 */
export async function cancelAsk(
  ctx: ProtocolContext,
  payer: Payer,
  id: string,
  now?: number,
): Promise<BuiltTx> {
  const q = await requireQuestion(ctx, id);
  if (q.datum.state.kind !== "open") throw new Error("only an open question can be cancelled");
  const { question } = q.datum;
  const t = now ?? (await nowOf(ctx));
  const window =
    t < question.cancelBy
      ? // a short window: a bound far ahead can not be turned into a time by the node
        validity({ until: Math.min(question.cancelBy - 1, t + ctx.timing.answerTtlMs) })
      : validity({ from: question.answerBy + 1 });
  if (t >= question.cancelBy && t <= question.answerBy) {
    throw new Error("the cancel time has passed: a question can be taken back only before it, or after the last moment to answer");
  }
  const record: State = { kind: "final", answer: "void", evidenceUrl: "", how: "cancelled" };
  return build(
    ctx,
    [
      spendQuestion(ctx, q, { kind: "cancelAsk" }),
      recordOutput(ctx, q, record),
      guard.pubKey({ keyHash: keyHashOf(question.requester) }),
      payout(question.requester, question.reward, id),
      window,
    ],
    payer,
  );
}

// ----------------------------------------------------------------- answer

/**
 * Answer an open question, locking the bond. The answer is stamped with the
 * upper end of the transaction's validity, which is also when the challenge
 * window starts.
 */
export async function answer(
  ctx: ProtocolContext,
  payer: Payer,
  id: string,
  input: { answer: Verdict; evidenceUrl?: string; answerer?: string },
  now?: number,
): Promise<{ built: BuiltTx; at: number }> {
  const q = await requireQuestion(ctx, id);
  if (q.datum.state.kind !== "open") throw new Error("the question is not open");
  const { question, terms } = q.datum;
  const t = now ?? (await nowOf(ctx));
  const until = Math.min(question.answerBy, t + ctx.timing.answerTtlMs);
  const at = slotStart(ctx.builder, until);
  const answerer = input.answerer ?? (await payerAddress(ctx, payer));
  const evidenceUrl = input.evidenceUrl ?? "";
  const next: State = { kind: "answered", answer: input.answer, answerer, at, evidenceUrl };
  const built = await build(
    ctx,
    [
      spendQuestion(ctx, q, { kind: "answer", answer: input.answer, answerer, evidenceUrl }),
      questionOutput(ctx, q.datum, next, addLovelace(q.utxo.output.amount, terms.bond)),
      validity({ from: question.eventTime, until }),
    ],
    payer,
  );
  return { built, at };
}

// ------------------------------------------------- finalise unchallenged

/**
 * Settle an answer nobody challenged, once its window has closed. The
 * answerer gets the bond back and the reward less the fee.
 */
export async function finaliseUnchallenged(
  ctx: ProtocolContext,
  payer: Payer,
  id: string,
): Promise<BuiltTx> {
  const q = await requireQuestion(ctx, id);
  const { state, terms, question } = q.datum;
  if (state.kind !== "answered") throw new Error("the question is not answered");
  const fee = feeOf(question.reward, terms.feeBps);
  const final: State = {
    kind: "final",
    answer: state.answer,
    evidenceUrl: state.evidenceUrl,
    how: "unchallenged",
  };
  return build(
    ctx,
    [
      spendQuestion(ctx, q, { kind: "finaliseUnchallenged" }),
      recordOutput(ctx, q, final),
      payout(state.answerer, terms.bond + question.reward - fee, id),
      fee > 0n && payout(terms.feeAddress, fee, id),
      validity({ from: state.at + terms.answerWindow }),
    ],
    payer,
  );
}
