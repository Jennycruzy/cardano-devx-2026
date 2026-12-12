import { decodeRecord, type DeploymentRecord } from "@off/record";

import { DEPLOYMENT_FILE } from "../config";

/** What the deployment file carries on top of the protocol's own record. All optional. */
export type Extras = {
  /** The bet script's terms. Without them the bet pages stay empty. */
  bet?: { feeBps: number; feeAddress: string };
  /** The labelled demo bot, whose wrong answers the replay page offers to challenge. */
  demo?: { botAddress: string };
  /** The keeper wallet, which takes the closing steps; the replay page shows when it last acted. */
  keeper?: { address: string };
};

export type Deployment = { record: DeploymentRecord } & Extras;

/** Read a deployment file's text. Throws a plain message when it is not a deployment. */
export function parseDeployment(text: string): Deployment {
  const record = decodeRecord(text);
  const raw = JSON.parse(text) as Record<string, any>;
  const bet = raw.bet;
  const demo = raw.demo;
  const keeper = raw.keeper;
  return {
    record,
    bet:
      bet && typeof bet.feeBps === "number" && typeof bet.feeAddress === "string"
        ? { feeBps: bet.feeBps, feeAddress: bet.feeAddress }
        : undefined,
    demo: demo && typeof demo.botAddress === "string" ? { botAddress: demo.botAddress } : undefined,
    keeper: keeper && typeof keeper.address === "string" ? { address: keeper.address } : undefined,
  };
}

// The deployment files in the repository's deployments/ folder, read at build time.
const files = import.meta.glob("../../../deployments/*.json", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

export type Loaded =
  | { ok: true; deployment: Deployment; file: string }
  | { ok: false; file: string; reason: "missing" | "unreadable"; detail?: string };

/** The deployment named by VITE_DEPLOYMENT, or why there is none. */
export function loadDeployment(file = DEPLOYMENT_FILE, available: Record<string, string> = files): Loaded {
  const base = file.split("/").pop()!;
  const key = Object.keys(available).find((k) => k.endsWith("/" + base));
  if (key === undefined) return { ok: false, file, reason: "missing" };
  try {
    return { ok: true, deployment: parseDeployment(available[key]!), file };
  } catch (e) {
    return { ok: false, file, reason: "unreadable", detail: e instanceof Error ? e.message : String(e) };
  }
}
