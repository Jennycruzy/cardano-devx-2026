import {
  daoSettingsToData,
  type DaoSettings,
  type ProposalThresholds,
  type ProposalTimingConfig,
  proposalScript,
  SETTINGS_TOKEN_NAME,
  type SettingsParams,
  settingsScript,
  settingsTypedScript,
  stakeScript,
  voteScript,
} from "@contracts-library/meshjs";
import {
  applyParamsToScript,
  mConStr,
  type PlutusScript,
  resolveScriptHash,
  serializePlutusScript,
} from "@meshsdk/core";

import { type Blueprint, findValidator, requireBlueprint } from "./blueprint.js";
import { type Terms, type Verdict } from "./data.js";

/** Plutus language version of every validator. */
export const LANGUAGE_VERSION = "V3" as const;

export type OutRef = { txHash: string; outputIndex: number };

/**
 * Everything that fixes the protocol's scripts. It names public chain data
 * only (seed outputs, key hashes, policy ids) and is what a deployment is
 * saved as. Every script, hash and address derives from it.
 */
export type ProtocolParams = {
  /** One-shot output that makes the Settings NFT unique. */
  settingsSeed: OutRef;
  /** Payment key hash that may propose and apply changes to Settings. */
  settingsAuthKeyHash: string;
  /** Minimum ms between a proposal and its apply. */
  settingsApplyDelay: number;
  /**
   * One-shot output of the court's settings. Spending it is the only thing
   * their gate script ever approves, so they can never change.
   */
  courtSeed: OutRef;
  /** The token whose holders form the court (policy id and hex name). */
  courtToken: { policyId: string; name: string };
  courtThresholds: ProposalThresholds;
  courtTimings: ProposalTimingConfig;
};

export type Script = PlutusScript & { hash: string };

const withHash = (code: string): Script => ({
  code,
  version: LANGUAGE_VERSION,
  hash: resolveScriptHash(code, LANGUAGE_VERSION),
});

export const outRefData = (ref: OutRef) => mConStr(0, [ref.txHash, ref.outputIndex]);

/** The script address of a script, with no stake part. */
export function addressOf(script: PlutusScript, networkId: 0 | 1): string {
  return serializePlutusScript(script, undefined, networkId).address;
}

/** The three effect scripts of a court, one per verdict. */
export type Effects = Record<Verdict, Script>;

export type ProtocolScripts = {
  /** The one-time gate that is the court settings' only authority. */
  gate: Script;
  /** The court's settings (a library Settings instance). */
  courtSettings: Script;
  stake: Script;
  proposal: Script;
  vote: Script;
  /** Our Settings (a library typed Settings instance holding the terms). */
  settings: Script;
  answer: Script;
  effects: Effects;
};

export function settingsParamsOf(p: ProtocolParams): SettingsParams {
  const auth = { kind: "key", hash: p.settingsAuthKeyHash } as const;
  return {
    seedUtxo: p.settingsSeed,
    proposeAuth: auth,
    applyAuth: auth,
    applyDelay: p.settingsApplyDelay,
    settingsTokenName: SETTINGS_TOKEN_NAME,
  };
}

export function gateScript(courtSeed: OutRef, blueprint: Blueprint = requireBlueprint()): Script {
  return withHash(
    applyParamsToScript(findValidator(blueprint, "launch_gate.withdraw"), [outRefData(courtSeed)]),
  );
}

export function effectScript(
  proposalPolicy: string,
  answerHash: string,
  verdict: Verdict,
  blueprint: Blueprint = requireBlueprint(),
): Script {
  const outcome = mConStr(["yes", "no", "void"].indexOf(verdict), []);
  return withHash(
    applyParamsToScript(findValidator(blueprint, "effect.withdraw"), [
      proposalPolicy,
      answerHash,
      outcome,
    ]),
  );
}

/** Derive every script of the protocol from its parameters. */
export function deriveScripts(
  p: ProtocolParams,
  blueprint: Blueprint = requireBlueprint(),
): ProtocolScripts {
  const gate = gateScript(p.courtSeed, blueprint);
  const gateAuth = { kind: "script", hash: gate.hash } as const;
  const courtSettings = withHash(
    settingsScript({
      seedUtxo: p.courtSeed,
      proposeAuth: gateAuth,
      applyAuth: gateAuth,
      applyDelay: 0,
      settingsTokenName: SETTINGS_TOKEN_NAME,
    }).code,
  );
  const dao = {
    stakeTokenPolicy: p.courtToken.policyId,
    stakeTokenName: p.courtToken.name,
    settingsPolicy: courtSettings.hash,
    settingsTokenName: SETTINGS_TOKEN_NAME,
  };
  const stake = withHash(stakeScript(dao).code);
  const proposal = withHash(proposalScript(dao).code);
  const vote = withHash(voteScript(dao).code);

  const settings = withHash(settingsTypedScript(settingsParamsOf(p)).code);
  const answer = withHash(
    applyParamsToScript(findValidator(blueprint, "answer.spend"), [
      settings.hash,
      SETTINGS_TOKEN_NAME,
      proposal.hash,
    ]),
  );
  const effects: Effects = {
    yes: effectScript(proposal.hash, answer.hash, "yes", blueprint),
    no: effectScript(proposal.hash, answer.hash, "no", blueprint),
    void: effectScript(proposal.hash, answer.hash, "void", blueprint),
  };
  return { gate, courtSettings, stake, proposal, vote, settings, answer, effects };
}

/** The value of the court's settings UTxO. */
export function courtSettingsValue(p: ProtocolParams, scripts: ProtocolScripts) {
  const settings: DaoSettings = {
    thresholds: p.courtThresholds,
    timings: p.courtTimings,
    stakeValidator: scripts.stake.hash,
    proposalValidator: scripts.proposal.hash,
    voteValidator: scripts.vote.hash,
  };
  return daoSettingsToData(settings);
}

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
