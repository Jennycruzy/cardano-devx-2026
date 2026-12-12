export type UsedQuestion = { id: string; text: string; askTx: string; answerTx?: string; finaliseTx?: string };

/** What the consumers record names: the question each contract read, and the contracts run against them. */
export type Uses = {
  questions: { vesting: UsedQuestion; protection: UsedQuestion };
  authority: { yes: string; no: string; void: string };
  vestingAddress: string;
  protection: { hash: string; address: string };
  steps: Record<string, string>;
  rejected: { what: string; reason: string }[];
};

/** Read the consumers record. Returns undefined when there is none or it is not whole. */
export function parseUses(text: string | undefined): Uses | undefined {
  if (text === undefined) return undefined;
  try {
    const raw = JSON.parse(text) as Partial<Uses>;
    if (!raw.questions?.vesting || !raw.questions.protection || !raw.authority || !raw.vestingAddress || !raw.protection || !raw.steps) return undefined;
    return { ...(raw as Uses), rejected: raw.rejected ?? [] };
  } catch {
    return undefined;
  }
}

const files = import.meta.glob("../../../deployments/*-consumers.json", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

/** The consumers record of the network the site is built for. */
export function loadUses(network: string, available: Record<string, string> = files): Uses | undefined {
  const key = Object.keys(available).find((k) => k.endsWith(`/${network}-consumers.json`));
  return key === undefined ? undefined : parseUses(available[key]);
}

export type Row = { step: string; label: string; hash: string };

const LABELS: Record<string, string> = {
  "protection-ask": "Ask the question the vaults read",
  "protection-answer": "Answer it",
  "register-authority": "Register the question's Yes and No credentials",
  "lock-vesting-yes": "Lock funds in the library's vesting contract, released on Yes",
  "lock-vesting-no": "Lock funds in the library's vesting contract, released on No",
  "claim-vesting": "Open the vault that matches the result",
  "lock-protection-yes": "Lock funds in a price protection vault that pays the protected party on Yes",
  "lock-protection-no": "Lock funds in a price protection vault that pays the protected party on No",
  "settle-protection-yes": "Settle the Yes vault",
  "settle-protection-no": "Settle the No vault",
};

/** The transactions of one contract, in the order they were sent. */
export function rowsFor(uses: Uses, kind: "vesting" | "protection"): Row[] {
  const wanted = kind === "vesting"
    ? (s: string) => s === "register-authority" || s.includes("vesting")
    : (s: string) => s.includes("protection");
  return Object.entries(uses.steps)
    .filter(([step]) => wanted(step))
    .map(([step, hash]) => ({ step, label: LABELS[step] ?? step, hash }));
}
