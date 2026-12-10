import {
  type DaoSettings,
  launchParts,
  registerWithdrawalScript,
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
import { type Terms } from "./data.js";
import { launchSettings } from "./settings.js";
import {
  addressOf,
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
  /** Where reference scripts are kept. Default: the gate's own address, which can never be spent from. */
  refHolder?: string;
};

export type Deployment = {
  ctx: ProtocolContext;
  /** Transaction hashes by step. */
  steps: Record<string, string>;
};

const REF_BATCHES = (s: ProtocolScripts): Script[][] => [
  [s.answer, s.vote],
  [s.stake, s.proposal],
  [s.effects.yes, s.effects.no, s.effects.void],
];

/**
 * The terms must name exactly the three effects this deployment derives: a
 * verdict whose effect is another script could never settle its question.
 */
export function assertTermsNameOurEffects(terms: Terms, scripts: ProtocolScripts): void {
  const wanted = {
    effectYes: scripts.effects.yes.hash,
    effectNo: scripts.effects.no.hash,
    effectVoid: scripts.effects.void.hash,
  };
  for (const [field, hash] of Object.entries(wanted) as [keyof typeof wanted, string][]) {
    if (terms[field] !== hash) {
      throw new Error(`terms.${field} is ${terms[field]}, but the derived effect is ${hash}`);
    }
  }
}

/**
 * Every effect's credential must be registered, or the court's winner could
 * not be withdrawn from. Providers that can not report stake accounts are
 * taken at the word of the registration transaction.
 */
async function assertEffectsRegistered(input: DeployInput, scripts: ProtocolScripts): Promise<void> {
  for (const effect of [scripts.effects.yes, scripts.effects.no, scripts.effects.void]) {
    const reward = serializeRewardAddress(effect.hash, true, input.networkId as 0 | 1);
    let info: { active: boolean } | undefined;
    for (let attempt = 0; attempt < 10; attempt++) {
      try {
        info = await input.fetcher.fetchAccountInfo(reward);
      } catch {
        return; // this provider has no stake accounts to ask
      }
      if (info.active) break;
      await new Promise((r) => setTimeout(r, 1500));
    }
    if (!info?.active) throw new Error(`the credential of effect ${effect.hash} is not registered`);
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
  const steps: Record<string, string> = {};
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

  // The gate's credential must exist before it can authorise the launch.
  await run(
    "register-gate",
    await input.builder.build(registerWithdrawalScript(scripts.gate), { payer, canSelect }),
  );

  // The court's settings. Their only authority is the gate, which approves
  // the one transaction that spends the court seed: this one.
  const gateAuth = { kind: "script", hash: scripts.gate.hash } as const;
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

  // Our Settings, holding the terms new questions are asked under.
  await run(
    "launch-settings",
    await launchSettings(ctx, payer, input.terms(scripts), toMeshUtxo(own(params.settingsSeed)), canSelect),
  );

  // The scripts as reference scripts, so transactions stay small.
  const holder = input.refHolder ?? addressOf(scripts.gate, input.networkId);
  const refs: RefScripts = {};
  for (const [i, batch] of REF_BATCHES(scripts).entries()) {
    const built = await input.builder.build(
      batch.map((script, k) =>
        output({ label: `ref-${k}`, address: holder, value: {}, scriptRef: script }),
      ),
      { payer, canSelect },
    );
    await run(`reference-scripts-${i + 1}`, built);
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
  await run(
    "register-effects",
    await input.builder.build(
      [yes, no, none].map((e) => registerWithdrawalScript(e)),
      { payer, canSelect },
    ),
  );

  await assertEffectsRegistered(input, scripts);

  return { ctx, steps };
}

export type { DaoSettings };
