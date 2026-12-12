import { claimParts } from "@contracts-library/meshjs";
import { type BuiltTx, mConStr0, output, referenceInput, spend } from "@meshsdk/core";
import { expect } from "vitest";

import { authorityScript, registerAuthority } from "../src/bet.js";
import {
  claimGated,
  findGated,
  findProtections,
  lockGated,
  lockProtection,
  PROTECTION_MARGIN_MS,
  protectionActionToData,
  protectionMarket,
  type ProtectionUtxo,
  settleProtection,
  expireProtection,
  vestingAddress,
} from "../src/consumers.js";
import { build, chainNow, lovelaceOf, slotStart } from "../src/context.js";
import { type Verdict } from "../src/data.js";
import { outRefData } from "../src/scripts.js";
import { answer, ask, cancelAsk, finaliseUnchallenged, payerAddress, requireQuestion } from "../src/questions.js";
import { ANSWER_WINDOW, REWARD } from "./protocol.js";
import { ctxOf, failsWith, lovelaceAt, paidTo, type World } from "./scenarios.js";

const EVAL_FAILED = /script evaluation failed/;
const LOCKED = 5_000_000n;

/** Settle an open question with `verdict`: unanswered and cancelled for void, otherwise answered and left unchallenged. */
async function settle(w: World, id: string, verdict: Verdict): Promise<void> {
  const ctx = ctxOf(w);
  if (verdict === "void") {
    // a requester who takes the question back leaves a settled void record
    await w.env.send(await cancelAsk(ctx, w.actors.requester, id), "cancel-ask");
    return;
  }
  await w.env.waitUntil((await requireQuestion(ctx, id)).datum.question.eventTime + 1_000);
  const { built, at } = await answer(ctx, w.actors.answerer, id, { answer: verdict, evidenceUrl: "https://example.org/evidence" });
  await w.env.send(built, "answer");
  await w.env.waitUntil(at + ANSWER_WINDOW);
  await w.env.send(await finaliseUnchallenged(ctx, w.actors.keeper, id), "finalise-unchallenged");
}

async function settledAs(w: World, verdict: Verdict): Promise<string> {
  const id = await openQuestion(w);
  await settle(w, id, verdict);
  return id;
}

/** A question whose event is a minute away: open, and not yet settled. */
async function openQuestion(w: World): Promise<string> {
  const ctx = ctxOf(w);
  const now = await chainNow(w.env.fetcher);
  const { built, id } = await ask(ctx, w.actors.requester, {
    text: "Is the price at or above the line?",
    source: "the price page",
    eventTime: slotStart(w.env.builder, now + 60_000),
    cancelBy: slotStart(w.env.builder, now + 30_000),
    voidRule: "void if the page is down",
    requester: await payerAddress(ctx, w.actors.requester),
    reward: REWARD,
    answerBy: slotStart(w.env.builder, now + 3_600_000),
  });
  await w.env.send(built, "ask");
  return id;
}

// ------------------------------------------------------ the library's vesting

const vaultFor = async (w: World, id: string, verdict: Verdict) => {
  const now = await chainNow(w.env.fetcher);
  return {
    questionId: id,
    verdict,
    locker: await payerAddress(ctxOf(w), w.actors.keeper),
    lovelace: LOCKED,
    startTime: slotStart(w.env.builder, now - 60_000),
    endTime: slotStart(w.env.builder, now - 30_000),
    recoveryTime: slotStart(w.env.builder, now + 86_400_000),
  };
};

async function lockedGated(w: World, id: string, verdict: Verdict) {
  const ctx = ctxOf(w);
  const built = await lockGated(ctx, w.actors.keeper, await vaultFor(w, id, verdict));
  await w.env.send(built, `lock-vesting-${verdict}`);
  const authority = authorityScript(ctx.scripts.answer.hash, id, verdict);
  const found = (await findGated(ctx, authority.hash)).find((g) => g.utxo.input.txHash === built.txHash);
  if (found === undefined) throw new Error("the vesting vault is not on chain");
  return found;
}

const validFromNow = async (w: World) => slotStart(w.env.builder, await chainNow(w.env.fetcher));

/**
 * The library's vesting contract, unchanged, with the authority script of a
 * question's result as its beneficiary: it pays out only in a transaction that
 * shows the question settled with exactly that result.
 */
export async function vestingOpensOnlyForTheSettledResult(w: World, settled: Verdict) {
  const ctx = ctxOf(w);
  const { actors, env } = w;
  const id = await openQuestion(w);
  await env.send(await registerAuthority(ctx, actors.keeper, id), "register-authority");
  expect(vestingAddress(ctx)).toMatch(/^addr_test/);
  const verdicts: Verdict[] = ["yes", "no", "void"];
  const vaults = {} as Record<Verdict, Awaited<ReturnType<typeof lockedGated>>>;
  for (const v of verdicts) vaults[v] = await lockedGated(w, id, v);
  // the vault carries the library's own datum: the beneficiary is a script credential
  expect(vaults.yes.datum.beneficiary.kind).toBe("script");
  expect(vaults.yes.datum.beneficiary.hash).toBe(authorityScript(ctx.scripts.answer.hash, id, "yes").hash);
  expect(vaults.yes.datum.beneficiary.hash).not.toBe(vaults.no.datum.beneficiary.hash);

  // the question is open: no vault opens
  for (const v of verdicts) {
    await failsWith(`claim ${v} while open`, EVAL_FAILED, claimGated(ctx, actors.judge, vaults[v], id, v, await validFromNow(w)));
  }

  await settle(w, id, settled);
  // every other result stays shut
  for (const v of verdicts.filter((x) => x !== settled)) {
    await failsWith(`claim ${v} when the question settled ${settled}`, EVAL_FAILED, claimGated(ctx, actors.judge, vaults[v], id, v, await validFromNow(w)));
  }
  // anyone can open the right one; the funds go to whoever builds the transaction
  const claimer = await payerAddress(ctx, actors.judge);
  const before = await lovelaceAt(env, claimer);
  const built = await claimGated(ctx, actors.judge, vaults[settled], id, settled, await validFromNow(w));
  await env.send(built, `claim-vesting-${settled}`);
  expect(paidTo(built, claimer)).toBeGreaterThanOrEqual(LOCKED - 500_000n);
  expect((await lovelaceAt(env, claimer)) - before).toBeGreaterThan(LOCKED - 1_000_000n);
  // and the vault is spent
  const left = await findGated(ctx, vaults[settled].datum.beneficiary.hash);
  expect(left.some((g) => g.utxo.input.txHash === vaults[settled].utxo.input.txHash)).toBe(false);
}

/** A vault that names one question can not be opened by another question's settled record. */
export async function vestingRefusesAnotherQuestion(w: World) {
  const ctx = ctxOf(w);
  const { actors, env } = w;
  const named = await openQuestion(w);
  const settled = await settledAs(w, "yes");
  await env.send(await registerAuthority(ctx, actors.keeper, named, ["yes"]), "register-authority");
  const vault = await lockedGated(w, named, "yes");

  // the right authority, but the reference is another question that did settle yes
  const q = await requireQuestion(ctx, settled);
  const authority = authorityScript(ctx.scripts.answer.hash, named, "yes");
  await failsWith(
    "claim with another question's record",
    EVAL_FAILED,
    build(
      ctx,
      [
        referenceInput({ utxo: q.utxo }),
        ...claimParts({
          vestingUtxo: vault.utxo,
          datum: vault.datum,
          validFrom: await validFromNow(w),
          authorizer: { scriptCbor: authority.code, redeemer: mConStr0([]) },
        }),
      ],
      actors.judge,
    ),
  );
  // and with no reference at all
  await failsWith(
    "claim with no record",
    EVAL_FAILED,
    build(
      ctx,
      claimParts({
        vestingUtxo: vault.utxo,
        datum: vault.datum,
        validFrom: await validFromNow(w),
        authorizer: { scriptCbor: authority.code, redeemer: mConStr0([]) },
      }),
      actors.judge,
    ),
  );
}

// ------------------------------------------------------------ price protection

async function protectedBy(w: World, id: string, paysOn: "yes" | "no", beneficiary: string) {
  const ctx = ctxOf(w);
  const market = protectionMarket(ctx);
  const { built, datum } = await lockProtection(ctx, market, w.actors.keeper, { questionId: id, beneficiary, paysOn, lovelace: LOCKED });
  await w.env.send(built, `lock-protection-${paysOn}`);
  const vault = (await findProtections(ctx, market)).find((v) => v.utxo.input.txHash === built.txHash);
  if (vault === undefined) throw new Error("the protection vault is not on chain");
  expect(vault.datum).toEqual(datum);
  return vault;
}

/**
 * Funds locked against a question: paid to the beneficiary on the named
 * result, and back to the funder on any other result and on void.
 */
export async function protectionPays(w: World, settled: "yes" | "no" | "void") {
  const ctx = ctxOf(w);
  const market = protectionMarket(ctx);
  const { actors, env } = w;
  const beneficiary = await payerAddress(ctx, actors.requester);
  const funder = await payerAddress(ctx, actors.keeper);
  const id = await openQuestion(w);
  const onYes = await protectedBy(w, id, "yes", beneficiary);
  const onNo = await protectedBy(w, id, "no", beneficiary);

  // not settled: nothing moves
  await failsWith("settle while open", /not settled yet/, settleProtection(ctx, market, actors.judge, onYes));

  if (settled === "void") {
    await env.send(await cancelAsk(ctx, actors.requester, id), "cancel-ask");
  } else {
    await env.waitUntil((await requireQuestion(ctx, id)).datum.question.eventTime + 1_000);
    const { built, at } = await answer(ctx, actors.answerer, id, { answer: settled, evidenceUrl: "https://example.org/evidence" });
    await env.send(built, "answer");
    // answered but not settled: still nothing moves
    await failsWith("settle while answered", /not settled yet/, settleProtection(ctx, market, actors.judge, onYes));
    await env.waitUntil(at + ANSWER_WINDOW);
    await env.send(await finaliseUnchallenged(ctx, actors.keeper, id), "finalise-unchallenged");
  }

  const beneficiaryBefore = await lovelaceAt(env, beneficiary);
  const funderBefore = await lovelaceAt(env, funder);
  const { built: toYes, paidTo: yesTo } = await settleProtection(ctx, market, actors.judge, onYes);
  await env.send(toYes, "settle-protection-yes");
  const { built: toNo, paidTo: noTo } = await settleProtection(ctx, market, actors.judge, onNo);
  await env.send(toNo, "settle-protection-no");

  const expected = (paysOn: "yes" | "no") => (settled === paysOn ? beneficiary : funder);
  expect(yesTo).toBe(expected("yes"));
  expect(noTo).toBe(expected("no"));
  expect(paidTo(toYes, yesTo)).toBe(LOCKED);
  expect(paidTo(toNo, noTo)).toBe(LOCKED);
  // the judge paid for both transactions; the beneficiary and the funder gain exactly what the vaults owe them
  const owedToBeneficiary = settled === "void" ? 0n : LOCKED;
  expect((await lovelaceAt(env, beneficiary)) - beneficiaryBefore).toBe(owedToBeneficiary);
  expect((await lovelaceAt(env, funder)) - funderBefore).toBe(2n * LOCKED - owedToBeneficiary);
  const left = await findProtections(ctx, market);
  expect(left.some((v) => v.utxo.input.txHash === onYes.utxo.input.txHash || v.utxo.input.txHash === onNo.utxo.input.txHash)).toBe(false);
}

/** The attacks on a protection vault. */
export async function protectionAttacks(w: World) {
  const ctx = ctxOf(w);
  const market = protectionMarket(ctx);
  const { actors, env } = w;
  const beneficiary = await payerAddress(ctx, actors.requester);
  const funder = await payerAddress(ctx, actors.keeper);
  const id = await openQuestion(w);
  const a = await protectedBy(w, id, "yes", beneficiary);
  const b = await protectedBy(w, id, "yes", beneficiary);
  await env.waitUntil((await requireQuestion(ctx, id)).datum.question.eventTime + 1_000);
  const answered = await answer(ctx, actors.answerer, id, { answer: "yes", evidenceUrl: "https://example.org/evidence" });
  await env.send(answered.built, "answer");
  await env.waitUntil(answered.at + ANSWER_WINDOW);
  await env.send(await finaliseUnchallenged(ctx, actors.keeper, id), "finalise-unchallenged");
  const q = await requireQuestion(ctx, id);

  const spendBoth = (...pays: { address: string; lovelace: bigint; vault: ProtectionUtxo }[]) =>
    build(
      ctx,
      [
        spend.plutus({ utxo: a.utxo, script: market.script, redeemer: { data: protectionActionToData("settle") } }),
        spend.plutus({ utxo: b.utxo, script: market.script, redeemer: { data: protectionActionToData("settle") } }),
        referenceInput({ utxo: q.utxo }),
        ...pays.map((p) =>
          output({ address: p.address, value: { lovelace: p.lovelace }, datum: { type: "inline", data: outRefData(p.vault.utxo.input) } }),
        ),
      ],
      actors.judge,
    );
  // two vaults in one transaction: each is paid by its own tagged output, yet a spend allows only one
  await failsWith(
    "two vaults in one transaction",
    EVAL_FAILED,
    spendBoth({ address: beneficiary, lovelace: LOCKED, vault: a }, { address: beneficiary, lovelace: LOCKED, vault: b }),
  );
  await failsWith("two vaults, one shared payout", EVAL_FAILED, spendBoth({ address: beneficiary, lovelace: 2n * LOCKED, vault: a }));

  const one = (address: string, lovelace: bigint, tag: Parameters<typeof outRefData>[0], reference = true): Promise<BuiltTx> =>
    build(
      ctx,
      [
        spend.plutus({ utxo: a.utxo, script: market.script, redeemer: { data: protectionActionToData("settle") } }),
        ...(reference ? [referenceInput({ utxo: q.utxo })] : []),
        output({ address, value: { lovelace }, datum: { type: "inline", data: outRefData(tag) } }),
      ],
      actors.judge,
    );
  await failsWith("pay the funder when the result is yes", EVAL_FAILED, one(funder, LOCKED, a.utxo.input));
  await failsWith("pay too little", EVAL_FAILED, one(beneficiary, LOCKED - 1_000_000n, a.utxo.input));
  await failsWith("pay under another vault's tag", EVAL_FAILED, one(beneficiary, LOCKED, b.utxo.input));
  await failsWith("settle without showing the question", EVAL_FAILED, one(beneficiary, LOCKED, a.utxo.input, false));
  // a refund after the deadline is not for a settled question
  await failsWith("refund a settled question", /deadline has not passed|script evaluation failed/, expireProtection(ctx, market, actors.judge, a));

  // the right payout still works
  await env.send(await one(beneficiary, LOCKED, a.utxo.input), "settle-protection");
  expect(lovelaceOf(a.utxo)).toBe(LOCKED);
}

/**
 * A question nobody answers: after the deadline, and once its court could no
 * longer be running, the funder takes the funds back. A settled question's
 * vault can not be refunded that way.
 */
export async function protectionExpires(w: World) {
  const ctx = ctxOf(w);
  const market = protectionMarket(ctx);
  const { actors, env } = w;
  const beneficiary = await payerAddress(ctx, actors.requester);
  const funder = await payerAddress(ctx, actors.keeper);

  const silent = await openQuestion(w);
  const vault = await protectedBy(w, silent, "yes", beneficiary);
  const settledId = await openQuestion(w);
  const other = await protectedBy(w, settledId, "yes", beneficiary);

  // too early
  await failsWith("refund before the deadline", /deadline has not passed/, expireProtection(ctx, market, actors.judge, vault));

  await settle(w, settledId, "yes");
  const q = await requireQuestion(ctx, silent);
  await env.waitUntil(vault.datum.deadline + 5_000);
  expect(vault.datum.deadline).toBeGreaterThan(q.datum.question.answerBy + q.datum.terms.answerWindow + 2 * q.datum.terms.maxCourt + PROTECTION_MARGIN_MS);

  // the settled question's vault: showing its record makes the refund fail
  await failsWith("refund a vault whose question settled", EVAL_FAILED, expireProtection(ctx, market, actors.judge, other));

  const before = await lovelaceAt(env, funder);
  const built = await expireProtection(ctx, market, actors.judge, vault);
  await env.send(built, "expire-protection");
  expect(paidTo(built, funder)).toBe(LOCKED);
  expect((await lovelaceAt(env, funder)) - before).toBe(LOCKED);
  const left = await findProtections(ctx, market);
  expect(left.some((v) => v.utxo.input.txHash === vault.utxo.input.txHash)).toBe(false);
}
