// Everything the keeper reads from its environment. Phrases come only from
// the *_MNEMONIC variables and are never written anywhere.
//
//   CARDANO_NETWORK     preprod (default) or preview
//   CHAIN_PROVIDER      koios (default, no key)
//   DEPLOYMENT_FILE     the deployment record (default deployments/<network>.json)
//   KEEPER_MNEMONIC     takes the permissionless steps (required)
//   ASKER_MNEMONIC      the question bot's wallet (the bot is off without it)
//   ANSWERER_MNEMONIC   the answer bot's wallet (off without it)
//   REPLAY_MNEMONIC     the replay bot's wallet (off without it)
//   BLOCKFROST_KEY      lets the answer bot use Blockfrost as its fallback source
//   JUROR_<n>_MNEMONIC  a juror's own wallet, n = 1, 2, 3...; without any, the keeper's wallet is the juror
//   JUROR_<n>_PRICE     the price source that juror reads: coingecko or kraken (default: both, as the answer bot)
//   TICK_MS             time between rounds (default 60000)
//   ONCE                1: run one round and stop
//   REWARD_ADA          reward of each question the question bot asks (default 60)
//   BET_STAKES_ADA      stakes the bot offers its bets at, one after another (default 10,15,20,25)
//   KEEP_ADA           what the answer bot's wallet keeps; earnings above it go to the question bot (default 1000)
//   ASK_EVERY_MIN       minutes between batches of questions (default 120)
//   ASK_LEADS_MIN       how far ahead each question of a batch is due (default 30,60,90)
//   REPLAY_EVERY_MIN    minutes between demo questions (default 6)
//   REPLAY_LEAD_MIN     how far ahead a demo question is due (default 11)

import { DEFAULT_PLAN, type AskPlan } from "./schedule.ts";

/** Which price source a juror reads. Block facts come from Koios for every juror. */
export type PriceSource = "coingecko" | "kraken" | "both";

export type Juror = { name: string; mnemonic: string; price: PriceSource };

export type Config = {
  /** The jurors, each with its own key; empty when the keeper's wallet votes. */
  jurors: Juror[];
  network: "preprod" | "preview";
  deploymentFile: string | undefined;
  mnemonics: { keeper: string; asker?: string; answerer?: string; replay?: string };
  blockfrostKey?: string;
  tickMs: number;
  once: boolean;
  rewardLovelace: bigint;
  /** Stakes of the bets the question bot offers; each is cut to the question's cap when that is lower. */
  betStakesLovelace: bigint[];
  /** What the answer bot's wallet keeps; the rest goes back to the question bot's wallet. */
  keepLovelace: bigint;
  plan: AskPlan;
  replayEveryMs: number;
  replayLeadMs: number;
};

const number = (value: string | undefined, fallback: number, name: string): number => {
  if (value === undefined || value.trim() === "") return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`${name} must be a positive number`);
  return n;
};

const lovelace = (ada: number) => BigInt(Math.round(ada * 1_000_000));

export function readConfig(env: Record<string, string | undefined> = process.env): Config {
  const network = (env.CARDANO_NETWORK ?? "preprod").trim();
  if (network !== "preprod" && network !== "preview") throw new Error("CARDANO_NETWORK must be preprod or preview");
  if ((env.CHAIN_PROVIDER ?? "koios").trim() !== "koios") throw new Error("CHAIN_PROVIDER must be koios");
  const keeper = (env.KEEPER_MNEMONIC ?? "").trim();
  if (keeper === "") throw new Error("KEEPER_MNEMONIC is not set");
  const phrase = (name: string) => (env[name] ?? "").trim() || undefined;
  const leads = (env.ASK_LEADS_MIN ?? "")
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);
  const stakes = (env.BET_STAKES_ADA ?? "10,15,20,25")
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0)
    .map(lovelace);
  if (stakes.length === 0) throw new Error("BET_STAKES_ADA must list positive amounts");
  const jurors: Juror[] = [];
  for (let n = 1; n <= 9; n++) {
    const mnemonic = phrase(`JUROR_${n}_MNEMONIC`);
    if (mnemonic === undefined) continue;
    const price = (env[`JUROR_${n}_PRICE`] ?? "both").trim();
    if (price !== "coingecko" && price !== "kraken" && price !== "both") throw new Error(`JUROR_${n}_PRICE must be coingecko, kraken or both`);
    jurors.push({ name: `juror-${n}`, mnemonic, price });
  }
  return {
    jurors,
    network,
    deploymentFile: phrase("DEPLOYMENT_FILE"),
    mnemonics: { keeper, asker: phrase("ASKER_MNEMONIC"), answerer: phrase("ANSWERER_MNEMONIC"), replay: phrase("REPLAY_MNEMONIC") },
    blockfrostKey: phrase("BLOCKFROST_KEY"),
    tickMs: number(env.TICK_MS, 60_000, "TICK_MS"),
    once: (env.ONCE ?? "") === "1",
    rewardLovelace: lovelace(number(env.REWARD_ADA, 60, "REWARD_ADA")),
    betStakesLovelace: stakes,
    keepLovelace: lovelace(number(env.KEEP_ADA, 1_000, "KEEP_ADA")),
    plan: {
      everyMs: number(env.ASK_EVERY_MIN, DEFAULT_PLAN.everyMs / 60_000, "ASK_EVERY_MIN") * 60_000,
      leadsMin: leads.length > 0 ? leads : DEFAULT_PLAN.leadsMin,
    },
    replayEveryMs: number(env.REPLAY_EVERY_MIN, 6, "REPLAY_EVERY_MIN") * 60_000,
    replayLeadMs: number(env.REPLAY_LEAD_MIN, 11, "REPLAY_LEAD_MIN") * 60_000,
  };
}
