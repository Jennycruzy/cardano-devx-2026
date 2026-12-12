// The questions the bots ask, written to the question rule (one named source,
// one exact UTC time, one fallback source, an explicit void condition, no
// opinion words), and the reading of them back: the answer bot works only
// from the text it finds on chain.

import type { Verdict } from "../../off-chain/src/data.ts";
import { checkQuestion, fmtUtc, parseUtc, type QuestionForm } from "../../frontend/src/lib/questionRule.ts";
import { pricesAgree, type Sources } from "./sources.ts";

/** Every question of the replay bot starts with this, so nobody mistakes it for a real one. */
export const DEMO_PREFIX = "Demo: faked result — ";

export type Kind =
  | { kind: "price"; threshold: number; eventTime: number }
  | { kind: "block"; height: number; eventTime: number };

const when = (eventTime: number) => {
  const [date, time] = fmtUtc(eventTime).split(" ");
  return `${time} UTC on ${date}`;
};

export const priceText = (threshold: number, eventTime: number) =>
  `Is the ADA/USD price on CoinGecko at or above ${threshold.toFixed(4)} USD at ${when(eventTime)}?`;

export const blockText = (height: number, eventTime: number) =>
  `Was Cardano preprod block ${height} created at or before ${when(eventTime)}?`;

const PRICE = /^Is the ADA\/USD price on CoinGecko at or above (\d+\.\d{4}) USD at (\d{2}:\d{2}) UTC on (\d{4}-\d{2}-\d{2})\?$/;
const BLOCK = /^Was Cardano preprod block (\d+) created at or before (\d{2}:\d{2}) UTC on (\d{4}-\d{2}-\d{2})\?$/;

export const isDemo = (text: string) => text.startsWith(DEMO_PREFIX);

/** Read a question's text back into what it asks. Anything not written by these templates is left alone. */
export function parseQuestion(text: string): Kind | undefined {
  const bare = isDemo(text) ? text.slice(DEMO_PREFIX.length) : text;
  const price = PRICE.exec(bare);
  if (price) {
    const eventTime = parseUtc(`${price[3]} ${price[2]}`);
    return Number.isNaN(eventTime) ? undefined : { kind: "price", threshold: Number(price[1]), eventTime };
  }
  const block = BLOCK.exec(bare);
  if (block) {
    const eventTime = parseUtc(`${block[3]} ${block[2]}`);
    return Number.isNaN(eventTime) ? undefined : { kind: "block", height: Number(block[1]), eventTime };
  }
  return undefined;
}

const PRICE_SOURCES = {
  source: "https://www.coingecko.com/en/coins/cardano",
  fallbackSource: "https://www.kraken.com/prices/cardano",
  voidRule: "Void if CoinGecko and Kraken are unavailable or differ by more than 1% at that time.",
};
/** A page that shows the exact block, so a reader can check its time in one click. */
const blockSources = (height: number) => ({
  source: `https://preprod.koios.rest/api/v1/blocks?block_height=eq.${height}`,
  fallbackSource: "Blockfrost",
  voidRule: "Void if Koios and Blockfrost are unavailable or disagree about the block at that time.",
});

export type Asked = { text: string; source: string; voidRule: string; eventTime: number };

/** The form of a question, checked against the rule. `lead` is how far ahead the rule is checked from. */
export function formFor(kind: Kind, now: number, demo = false): Asked {
  const text = (demo ? DEMO_PREFIX : "") + (kind.kind === "price" ? priceText(kind.threshold, kind.eventTime) : blockText(kind.height, kind.eventTime));
  const sources = kind.kind === "price" ? PRICE_SOURCES : blockSources(kind.height);
  const form: QuestionForm = { text, ...sources, eventTimeUtc: fmtUtc(kind.eventTime) };
  const checked = checkQuestion(form, now);
  if (!checked.ok) throw new Error(`the question breaks the question rule: ${JSON.stringify(checked.errors)}`);
  return { text: checked.text, source: checked.source, voidRule: checked.voidRule, eventTime: checked.eventTime };
}

/** The whole minute at or after `ms`. */
export const minuteAfter = (ms: number) => Math.ceil(ms / 60_000) * 60_000;

/** Which side a bot's offer takes: fixed by the question id, so a retry offers the same side. */
export const sideFor = (id: string): "yes" | "no" => (parseInt(id.slice(-2), 16) % 2 === 0 ? "yes" : "no");

// ----------------------------------------------------------------- answering

export type Decision = { verdict: Verdict; evidenceUrl: string };

/** How long after its time a live price may still stand for the price at that time. */
export const PRICE_GRACE_MS = 5 * 60_000;

/**
 * What the named sources say, or nothing when they can not yet be read (the
 * caller tries again on the next round).
 */
export async function decide(kind: Kind, now: number, sources: Sources): Promise<Decision | undefined> {
  if (now < kind.eventTime) return undefined;
  if (kind.kind === "price") {
    // a live price only stands for the price at that time shortly after it
    if (now > kind.eventTime + PRICE_GRACE_MS) return undefined;
    const [gecko, kraken] = await Promise.all([sources.coingecko(), sources.kraken()]);
    if (gecko && kraken && !pricesAgree(gecko.value, kraken.value)) {
      return { verdict: "void", evidenceUrl: `${gecko.url}#coingecko=${gecko.value}&kraken=${kraken.value}` };
    }
    const used = gecko ?? kraken;
    if (!used) return undefined;
    return { verdict: used.value >= kind.threshold ? "yes" : "no", evidenceUrl: `${used.url}#price=${used.value}` };
  }
  const koios = await sources.koiosBlock(kind.height);
  if (koios && koios !== "missing") return byBlockTime(kind, koios.time, koios.url);
  if (koios === "missing") {
    const tip = await sources.koiosTip();
    if (tip !== undefined && tip < kind.height) return notYetCreated(kind, tip);
  }
  const frontier = await sources.blockfrostBlock(kind.height);
  if (frontier && frontier !== "missing") return byBlockTime(kind, frontier.time, frontier.url);
  if (frontier === "missing") {
    const tip = await sources.blockfrostTip();
    if (tip !== undefined && tip < kind.height) return notYetCreated(kind, tip);
  }
  return undefined;
}

const byBlockTime = (kind: Extract<Kind, { kind: "block" }>, timeSeconds: number, url: string): Decision => ({
  verdict: timeSeconds * 1000 <= kind.eventTime ? "yes" : "no",
  evidenceUrl: `${url}#time=${timeSeconds}`,
});

const notYetCreated = (kind: Extract<Kind, { kind: "block" }>, tip: number): Decision => ({
  verdict: "no",
  evidenceUrl: `https://preprod.koios.rest/api/v1/tip#block_no=${tip}&asked=${kind.height}`,
});

/** The opposite of a verdict, for the replay bot's deliberate mistake. A void has no opposite. */
export const wrongVerdict = (v: Verdict): Verdict | undefined => (v === "yes" ? "no" : v === "no" ? "yes" : undefined);
