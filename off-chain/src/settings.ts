import {
  applyParts,
  closeParts,
  launchParts,
  proposalTiming,
  proposeParts,
  SETTINGS_TOKEN_NAME,
  type SettingsDatum,
  settingsScriptAddress,
} from "@contracts-library/meshjs";
import { type BuiltTx, deserializeDatum, type Utxo, type UTxO } from "@meshsdk/core";

import {
  answerSettingsToData,
  termsFromSettings,
  type Terms,
} from "./data.js";
import { build, chainNow, type Payer, type ProtocolContext } from "./context.js";
import { settingsParamsOf } from "./scripts.js";

// Our Settings: a contracts-library Settings instance whose value is the
// terms new questions are asked under. A question copies the terms when it is
// asked, so changing Settings never touches a question that already exists.

/**
 * How long a propose transaction stays valid by default. It must outlast
 * block production plus submission; the apply delay counts from its end.
 */
export const PROPOSE_TTL_MS = 120_000;

type Json = { constructor?: number | bigint; fields?: Json[]; int?: number | bigint };

export type SettingsState = {
  terms: Terms;
  pending: { terms: Terms; applyAfter: number } | null;
};

const settingsUnit = (ctx: ProtocolContext) => ctx.scripts.settings.hash + SETTINGS_TOKEN_NAME;

/** Address of the Settings script. */
export const settingsAddress = (ctx: ProtocolContext) =>
  settingsScriptAddress(ctx.scripts.settings, ctx.networkId);

/** The Settings UTxO, or undefined when it is not on chain. */
export async function findSettings(ctx: ProtocolContext): Promise<UTxO | undefined> {
  const utxos = await ctx.fetcher.fetchAddressUTxOs(settingsAddress(ctx), settingsUnit(ctx));
  return utxos.find((u) => u.output.plutusData !== undefined);
}

/** Decode a Settings UTxO's datum. */
export function decodeSettings(
  cbor: string,
  networkId = 0,
): { state: SettingsState; datum: SettingsDatum } {
  const j = deserializeDatum<Json>(cbor);
  const [current, next, nextApply] = j.fields ?? [];
  if (current === undefined || next === undefined || nextApply === undefined) {
    throw new Error("not a Settings datum");
  }
  const terms = termsFromSettings(current, networkId);
  const pendingTerms = Number(next.constructor) === 0 ? termsFromSettings(next.fields![0]!, networkId) : null;
  const applyAfter = Number(nextApply.constructor) === 0 ? Number(nextApply.fields![0]!.int) : null;
  const pending =
    pendingTerms && applyAfter !== null ? { terms: pendingTerms, applyAfter } : null;
  return {
    state: { terms, pending },
    datum: {
      current: answerSettingsToData(terms),
      next: pending ? answerSettingsToData(pending.terms) : null,
      nextApply: pending ? pending.applyAfter : null,
    },
  };
}

/** The Settings UTxO with its decoded state. Throws when there is none. */
export async function fetchSettings(ctx: ProtocolContext) {
  const utxo = await findSettings(ctx);
  if (utxo === undefined) throw new Error(`Settings UTxO not found at ${settingsAddress(ctx)}`);
  return { utxo, ...decodeSettings(utxo.output.plutusData!, ctx.networkId) };
}

/**
 * Launch Settings with `terms`. The payer must own the seed output named in
 * the protocol's parameters and hold the authority key.
 */
export async function launchSettings(
  ctx: ProtocolContext,
  payer: Payer,
  terms: Terms,
  seed: UTxO,
  canSelect?: (utxo: Utxo) => boolean,
): Promise<BuiltTx> {
  const auth = { kind: "key", hash: ctx.params.settingsAuthKeyHash } as const;
  return build(
    ctx,
    launchParts({
      script: ctx.scripts.settings,
      seedUtxo: seed,
      datum: { current: answerSettingsToData(terms), next: null, nextApply: null },
      applyAuth: auth,
      networkId: ctx.networkId,
      minUtxoLovelace: 4_000_000n,
    }),
    payer,
    canSelect,
  );
}

/**
 * Propose new terms. Returns the unsigned transaction and the earliest time
 * (POSIX ms) the proposal can be applied.
 */
export async function proposeTerms(
  ctx: ProtocolContext,
  payer: Payer,
  terms: Terms,
  options: { now?: number; ttlMs?: number } = {},
): Promise<{ built: BuiltTx; applyAfter: number }> {
  const validFrom = options.now ?? (await chainNow(ctx.fetcher));
  const { utxo, datum } = await fetchSettings(ctx);
  const timing = {
    validFrom,
    applyDelay: ctx.params.settingsApplyDelay,
    ttlMs: options.ttlMs ?? PROPOSE_TTL_MS,
  };
  const built = await build(
    ctx,
    proposeParts({
      ...timing,
      script: ctx.scripts.settings,
      settingsUtxo: utxo,
      datum,
      newValue: answerSettingsToData(terms),
      proposeAuth: { kind: "key", hash: ctx.params.settingsAuthKeyHash },
    }),
    payer,
  );
  return { built, applyAfter: proposalTiming(timing).nextApply };
}

/** Make the pending proposal current. */
export async function applyTerms(
  ctx: ProtocolContext,
  payer: Payer,
  now?: number,
): Promise<BuiltTx> {
  const validFrom = now ?? (await chainNow(ctx.fetcher));
  const { utxo, datum } = await fetchSettings(ctx);
  return build(
    ctx,
    applyParts({
      script: ctx.scripts.settings,
      settingsUtxo: utxo,
      datum,
      validFrom,
      applyAuth: { kind: "key", hash: ctx.params.settingsAuthKeyHash },
    }),
    payer,
  );
}

/** Close Settings: burn its NFT. Questions already asked are not affected. */
export async function closeSettings(ctx: ProtocolContext, payer: Payer): Promise<BuiltTx> {
  const { utxo } = await fetchSettings(ctx);
  return build(
    ctx,
    closeParts({
      script: ctx.scripts.settings,
      settingsUtxo: utxo,
      applyAuth: { kind: "key", hash: ctx.params.settingsAuthKeyHash },
    }),
    payer,
  );
}

export { settingsParamsOf };
