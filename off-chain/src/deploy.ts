import {
  type DaoSettings,
  launchParts,
  registerWithdrawalScript,
  SETTINGS_TOKEN_NAME,
  settingsScriptAddress,
} from "@contracts-library/meshjs";
import {
  type BuiltTx,
  type IFetcher,
  output,
  serializeRewardAddress,
  type TxBuilder,
  toMeshUtxo,
} from "@meshsdk/core";

import {
  assertTimingFits,
  protocolContext,
  type Timing,
  type Payer,
  type ProtocolContext,
  type RefScripts,
} from "./context.js";
import { decodeCourtSettings } from "./dao-data.js";
import { type Terms } from "./data.js";
import { decodeSettings, launchSettings } from "./settings.js";
import {
  addressOf,
  assertTermsNameOurEffects,
  courtSettingsValue,
  deriveScripts,
  type OutRef,
  type ProtocolParams,
  type ProtocolScripts,
  type Script,
} from "./scripts.js";

// Bring the protocol up: the court's settings (immutable from their first
// block), our Settings, the scripts as reference scripts, and the effect
// credentials a court can only end if they are registered.
//
// Every step is a separate transaction, passed to `send` (which signs,
// submits and waits for it) before the next is built.

export type DeployInput = {
  builder: TxBuilder;
  fetcher: IFetcher;
  networkId: 0 | 1;
  /** Transaction lifetimes; public networks by default. */
  timing?: Timing;
  params: ProtocolParams;
  /** Builds the terms from the derived scripts (they name the effects). */
  terms: (scripts: ProtocolScripts) => Terms;
  /** The wallet that owns both seed outputs and the Settings authority key. */
  payer: Payer;
  send: (built: BuiltTx, step: string) => Promise<void>;
  /**
   * What an earlier, interrupted run recorded. Steps already done are skipped
   * (each is also checked against the chain), so a run can be repeated until
   * it ends.
   */
  previous?: { steps: Record<string, string>; refs: RefScripts };
  /** Where reference scripts are kept. Default: the gate's own address, which can never be spent from. */
  refHolder?: string;
};

export type Deployment = {
  ctx: ProtocolContext;
  /** Transaction hashes by step. */
  steps: Record<string, string>;
  /** Where each script's reference copy sits. */
  refs: RefScripts;
};

const REF_BATCHES = (s: ProtocolScripts): Script[][] => [
  [s.answer, s.vote],
  [s.stake, s.proposal],
  [s.effects.yes, s.effects.no, s.effects.void],
];

const ALREADY_REGISTERED = /StakeKeyRegistered|already registered|StakeCredentialAlreadyRegistered|ConwayStakeKeyRegistered/i;
const UNSUPPORTED = /unsupported|not supported|not implemented/i;
const NOT_FOUND = /404|not found|not registered/i;
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Every effect's credential must be registered, or the court's winner could
 * not be withdrawn from. Only a provider that says it can not report stake
 * accounts is excused, and then the registration transaction itself must be
 * on chain. A missing account (404) means "not registered yet": it is asked
 * again, then it fails. So does any other error.
 */
export async function assertEffectsRegistered(
  fetcher: IFetcher,
  networkId: 0 | 1,
  scripts: ProtocolScripts,
  registrationTx: string | undefined,
  options: { attempts?: number; delayMs?: number } = {},
): Promise<void> {
  const attempts = options.attempts ?? 10;
  const delayMs = options.delayMs ?? 1500;
  for (const effect of [scripts.effects.yes, scripts.effects.no, scripts.effects.void]) {
    const reward = serializeRewardAddress(effect.hash, true, networkId);
    let lastError = "the account is not active";
    let active = false;
    for (let attempt = 0; attempt < attempts && !active; attempt++) {
      try {
        active = (await fetcher.fetchAccountInfo(reward)).active === true;
      } catch (e) {
        const message = messageOf(e);
        if (UNSUPPORTED.test(message) && !NOT_FOUND.test(message)) {
          if (registrationTx !== undefined) await assertTxOnChain(fetcher, registrationTx);
          return;
        }
        lastError = message;
      }
      if (!active && attempt + 1 < attempts) await new Promise((r) => setTimeout(r, delayMs));
    }
    if (!active) throw new Error(`the credential of effect ${effect.hash} is not registered (${lastError})`);
  }
}

/** The fallback for a provider with no stake accounts: the registration transaction is known to the chain. */
async function assertTxOnChain(fetcher: IFetcher, txHash: string): Promise<void> {
  let info: { hash?: string } | undefined;
  try {
    info = await fetcher.fetchTxInfo(txHash);
  } catch (e) {
    const message = messageOf(e);
    // a provider that can not report transactions either: nothing more to ask
    if (UNSUPPORTED.test(message)) return;
    throw new Error(`the effects' registration transaction ${txHash} is not on chain (${message})`);
  }
  if (info === undefined) throw new Error(`the effects' registration transaction ${txHash} is not on chain`);
}

/** Every reference script of a batch is still an unspent output that carries its script. */
async function refsStillThere(fetcher: IFetcher, batch: Script[], refs: OutRef[]): Promise<boolean> {
  try {
    for (const [i, ref] of refs.entries()) {
      const found = await fetcher.fetchUTxOs(ref.txHash, ref.outputIndex);
      if (found.length === 0 || found[0]!.output.scriptHash !== batch[i]!.hash) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function deploy(input: DeployInput): Promise<Deployment> {
  const { params, payer, send } = input;
  const scripts = deriveScripts(params);
  let ctx = protocolContext({
    builder: input.builder,
    fetcher: input.fetcher,
    networkId: input.networkId,
    timing: input.timing,
    params,
    scripts,
  });
  assertTermsNameOurEffects(input.terms(scripts), scripts);
  assertTimingFits(ctx.timing, input.terms(scripts), params.courtTimings);
  const steps: Record<string, string> = { ...input.previous?.steps };
  const run = async (step: string, built: BuiltTx) => {
    await send(built, step);
    steps[step] = built.txHash;
  };

  const snapshot = await input.builder.readPayer(payer);
  // Never pay for a step with a seed: each is spent by its own launch.
  const isSeed = (u: { txHash: string; outputIndex: number }) =>
    [params.settingsSeed, params.courtSeed].some(
      (s) => s.txHash === u.txHash && s.outputIndex === u.outputIndex,
    );
  const canSelect = (u: { txHash: string; outputIndex: number }) => !isSeed(u);
  const own = (ref: OutRef) => {
    const utxo = snapshot.utxos.find((u) => u.txHash === ref.txHash && u.outputIndex === ref.outputIndex);
    if (utxo === undefined) throw new Error(`the payer does not hold the seed ${ref.txHash}#${ref.outputIndex}`);
    return utxo;
  };
  const recorded = async (step: string) => {
    const hash = input.previous?.steps[step];
    if (hash === undefined) return false;
    try {
      return (await input.fetcher.fetchTxInfo(hash)) !== undefined;
    } catch (e) {
      return UNSUPPORTED.test(messageOf(e)); // a provider that can not look it up takes the record
    }
  };
  const settingsNft = async (script: Script, address: string) =>
    (await input.fetcher.fetchAddressUTxOs(address, script.hash + SETTINGS_TOKEN_NAME)).some(
      (u) => u.output.plutusData !== undefined,
    );

  // Some providers report an unregistered credential as active, so a
  // registration is tried unless it is on record, and "already registered"
  // from the chain counts as done.
  const register = async (step: string, scriptsToRegister: Script[]) => {
    if (await recorded(step)) return;
    try {
      await run(
        step,
        await input.builder.build(scriptsToRegister.map((e) => registerWithdrawalScript(e)), { payer, canSelect }),
      );
    } catch (e) {
      if (!ALREADY_REGISTERED.test(messageOf(e))) throw e;
    }
  };

  // The gate's credential must exist before it can authorise the launch.
  await register("register-gate", [scripts.gate]);

  // The court's settings. Their only authority is the gate, which approves
  // the one transaction that spends the court seed: this one.
  const gateAuth = { kind: "script", hash: scripts.gate.hash } as const;
  if (!(await settingsNft(scripts.courtSettings, settingsScriptAddress(scripts.courtSettings, input.networkId)))) {
    await run(
      "launch-court-settings",
      await input.builder.build(
        launchParts({
          script: scripts.courtSettings,
          seedUtxo: toMeshUtxo(own(params.courtSeed)),
          datum: { current: courtSettingsValue(params, scripts), next: null, nextApply: null },
          applyAuth: gateAuth,
          authorizer: { scriptCbor: scripts.gate.code, scriptHash: scripts.gate.hash },
          networkId: input.networkId,
          minUtxoLovelace: 4_000_000n,
        }),
        { payer, canSelect },
      ),
    );
  }

  // Our Settings, holding the terms new questions are asked under.
  if (!(await settingsNft(scripts.settings, settingsScriptAddress(scripts.settings, input.networkId)))) {
    await run(
      "launch-settings",
      await launchSettings(ctx, payer, input.terms(scripts), toMeshUtxo(own(params.settingsSeed)), canSelect),
    );
  }

  // The scripts as reference scripts, so transactions stay small.
  const holder = input.refHolder ?? addressOf(scripts.gate, input.networkId);
  const refs: RefScripts = {};
  for (const [i, batch] of REF_BATCHES(scripts).entries()) {
    const step = `reference-scripts-${i + 1}`;
    const before = batch.map((script) => input.previous?.refs[script.hash]);
    if (before.every((r) => r !== undefined) && (await refsStillThere(input.fetcher, batch, before as OutRef[]))) {
      batch.forEach((script, k) => {
        refs[script.hash] = before[k]!;
      });
      continue;
    }
    const built = await input.builder.build(
      batch.map((script, k) =>
        output({ label: `ref-${k}`, address: holder, value: {}, scriptRef: script }),
      ),
      { payer, canSelect },
    );
    await run(step, built);
    batch.forEach((script, k) => {
      const out = built.outputs.find((o) => o.address === holder && o.script !== undefined && o.label === `ref-${k}`);
      if (out === undefined) throw new Error("a reference script output is missing");
      refs[script.hash] = { txHash: built.txHash, outputIndex: out.outputIndex };
    });
  }
  ctx = { ...ctx, refs };

  // A court can only end with a winner if the winner's credential is
  // registered. Register all three now.
  const { yes, no, void: none } = scripts.effects;
  await register("register-effects", [yes, no, none]);

  await assertEffectsRegistered(input.fetcher, input.networkId, scripts, steps["register-effects"]);

  return { ctx, steps, refs };
}

export { assertTermsNameOurEffects };
export type { DaoSettings };

/**
 * Check a deployment against the chain, trusting nothing but the parameters:
 * the court's settings exist once, hold exactly the thresholds, phase lengths
 * and validators the parameters name, and have no change waiting. A court
 * whose settings token exists was launched through its one-shot seed, so the
 * seed is spent. Our Settings must name the derived effects, and every effect
 * credential must be registered. Throws on the first difference.
 */
export async function verifyDeployment(
  params: ProtocolParams,
  fetcher: IFetcher,
  networkId: 0 | 1,
): Promise<void> {
  const scripts = deriveScripts(params);
  const courtAddress = settingsScriptAddress(scripts.courtSettings, networkId);
  const token = scripts.courtSettings.hash + SETTINGS_TOKEN_NAME;
  const held = (await fetcher.fetchAddressUTxOs(courtAddress, token)).filter(
    (u) => u.output.plutusData !== undefined,
  );
  if (held.length !== 1) {
    throw new Error(`expected one court settings output at ${courtAddress}, found ${held.length}`);
  }
  const court = decodeCourtSettings(held[0]!.output.plutusData!);
  const text = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x));
  const same = (a: unknown, b: unknown) => text(a) === text(b);
  if (court.pending) throw new Error("the court settings have a change waiting to apply");
  if (!same(court.thresholds, params.courtThresholds)) throw new Error("the court's thresholds differ from the parameters");
  if (!same(court.timings, params.courtTimings)) throw new Error("the court's phase lengths differ from the parameters");
  if (court.stakeValidator !== scripts.stake.hash || court.proposalValidator !== scripts.proposal.hash || court.voteValidator !== scripts.vote.hash) {
    throw new Error("the court's settings name other validators than the derived ones");
  }

  const ours = (
    await fetcher.fetchAddressUTxOs(
      settingsScriptAddress(scripts.settings, networkId),
      scripts.settings.hash + SETTINGS_TOKEN_NAME,
    )
  ).find((u) => u.output.plutusData !== undefined);
  if (ours === undefined) throw new Error("our Settings are not on chain");
  assertTermsNameOurEffects(decodeSettings(ours.output.plutusData!, networkId).state.terms, scripts);

  await assertEffectsRegistered(fetcher, networkId, scripts, undefined);
}
