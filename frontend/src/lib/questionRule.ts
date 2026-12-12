// The question rule: every question has one named source, one exact UTC time,
// one fallback source, one explicit VOID condition, and no opinion words.
// Checked in the page before anything is signed.

export type QuestionForm = {
  text: string;
  source: string;
  fallbackSource: string;
  /** "YYYY-MM-DD HH:MM" in UTC */
  eventTimeUtc: string;
  voidRule: string;
};

export type RuleField = keyof QuestionForm;
export type RuleResult =
  | { ok: true; eventTime: number; source: string; text: string; voidRule: string }
  | { ok: false; errors: Partial<Record<RuleField, string>> };

/** Words that turn a fact into a view. A question holding one is refused. */
export const OPINION_WORDS = [
  "best", "worst", "good", "bad", "great", "better", "worse", "should", "ought", "beautiful", "ugly",
  "amazing", "awful", "likely", "unlikely", "probably", "maybe", "think", "feel", "believe", "opinion",
  "fair", "unfair", "popular", "successful", "impressive", "overrated", "underrated", "love", "hate",
  "reasonable", "significant", "huge", "tiny", "soon", "meaningful", "deserve", "deserves", "wins big",
];

/** Named sources that a person can look up and that do not change after the fact. */
export const KNOWN_SOURCES = [
  "CoinGecko", "CoinMarketCap", "Kraken", "Binance", "Coinbase", "Bitstamp", "Koios", "Cardanoscan",
  "Blockfrost", "Cexplorer", "Adastat", "Chainlink", "Pyth", "Yahoo Finance", "Federal Reserve",
  "US BLS", "ECB", "Etherscan", "Mempool", "Open-Meteo", "NOAA",
];

const SOCIAL = /(^|[^a-z])(x\.com|twitter|tweet|tweets|reddit|telegram|discord|facebook|instagram|tiktok|youtube comment|news|headline|headlines)([^a-z]|$)/i;
const URL_RE = /^https?:\/\/[^\s/]+\.[^\s/]+(\/\S*)?$/i;
const VOID_WORDS = /(unavailable|not published|no data|missing|cancel|postpone|delay|differ|disagree|down|outage|not available|unreachable|no result|abandon)/i;

const norm = (s: string) => s.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/+$/, "");

export function opinionWordsIn(text: string): string[] {
  const t = text.toLowerCase();
  return OPINION_WORDS.filter((w) => new RegExp(`(^|[^a-z])${w}([^a-z]|$)`).test(t));
}

/** Parse "YYYY-MM-DD HH:MM" (or with a T, or a trailing UTC/Z) as UTC; NaN when it is not exact. */
export function parseUtc(text: string): number {
  const m = /^\s*(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})\s*(?:UTC|Z)?\s*$/.exec(text);
  if (!m) return NaN;
  const [y, mo, d, h, mi] = m.slice(1).map(Number) as [number, number, number, number, number];
  const ms = Date.UTC(y, mo - 1, d, h, mi);
  const back = new Date(ms);
  // reject 31 February and 25:00
  if (back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d || h > 23 || mi > 59) return NaN;
  return ms;
}

function namedSource(s: string): "url" | "name" | null {
  const t = s.trim();
  if (URL_RE.test(t)) return "url";
  const low = t.toLowerCase();
  return KNOWN_SOURCES.some((k) => low.includes(k.toLowerCase())) ? "name" : null;
}

/** MIN_LEAD_MS: the event time must be at least this far ahead when a question is asked. */
export const MIN_LEAD_MS = 10 * 60_000;

export function checkQuestion(form: QuestionForm, now: number): RuleResult {
  const errors: Partial<Record<RuleField, string>> = {};
  const text = form.text.trim();
  const source = form.source.trim();
  const fallback = form.fallbackSource.trim();
  const voidRule = form.voidRule.trim();

  if (text.length < 15) errors.text = "Write the question in full: what is measured, the threshold, and when.";
  else if (text.length > 200) errors.text = "Keep the question under 200 characters.";
  else if (!/\?\s*$/.test(text)) errors.text = "Ask it as a yes or no question that ends with a question mark.";
  else if (!/\d/.test(text)) errors.text = "A question needs a number or a date to check against, such as a price or a block height.";
  const bad = opinionWordsIn(text);
  if (bad.length > 0) errors.text = `Opinion words are not allowed: ${bad.join(", ")}. Ask about something that can be looked up.`;

  if (source === "") errors.source = "Name one source that settles the question.";
  else if (SOCIAL.test(source)) errors.source = "Posts and news can be edited or deleted. Name a price feed or a chain explorer.";
  else if (namedSource(source) === null) {
    errors.source = "Use a link to the exact page, or a known source: " + KNOWN_SOURCES.slice(0, 6).join(", ") + ".";
  }

  if (fallback === "") errors.fallbackSource = "Name a second source to use if the first is unavailable.";
  else if (SOCIAL.test(fallback)) errors.fallbackSource = "Posts and news can be edited or deleted. Name a price feed or a chain explorer.";
  else if (namedSource(fallback) === null) errors.fallbackSource = "Use a link to the exact page, or a known source.";
  else if (source !== "" && norm(fallback) === norm(source)) errors.fallbackSource = "The fallback must be a different source.";

  const when = parseUtc(form.eventTimeUtc);
  if (Number.isNaN(when)) errors.eventTimeUtc = "Give one exact time in UTC, like 2026-12-20 14:00.";
  else if (when < now + MIN_LEAD_MS) errors.eventTimeUtc = "The time must be at least 10 minutes from now.";

  if (voidRule.length < 15) errors.voidRule = "Say exactly when the question is void, for example when the source is unavailable at that time.";
  else if (!VOID_WORDS.test(voidRule)) errors.voidRule = "Name the condition that voids it: source unavailable, event cancelled, sources disagree.";
  else if (opinionWordsIn(voidRule).length > 0) errors.voidRule = "Keep the void rule factual: no opinion words.";

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    eventTime: when,
    text,
    // the fallback travels with the source, so the answerer and the court read the same pair
    source: `${source} | fallback: ${fallback}`,
    voidRule,
  };
}

/** Ready-made forms that pass the rule, for the ask page. Sports, posts and news are templates only. */
export const TEMPLATES: { label: string; make: (now: number) => QuestionForm }[] = [
  {
    label: "ADA price",
    make: (now) => ({
      text: `Is the ADA/USD price on CoinGecko at or above 0.1200 USD at ${fmtUtc(now + 24 * 3600_000).slice(11)} UTC on ${fmtUtc(now + 24 * 3600_000).slice(0, 10)}?`,
      source: "https://www.coingecko.com/en/coins/cardano",
      fallbackSource: "https://www.kraken.com/prices/cardano",
      eventTimeUtc: fmtUtc(now + 24 * 3600_000),
      voidRule: "Void if either source is unavailable or the two prices differ by more than 1% at that time.",
    }),
  },
  {
    label: "Block height",
    make: (now) => ({
      text: `Is the Cardano preprod block height at or above 4,000,000 at ${fmtUtc(now + 24 * 3600_000).slice(11)} UTC on ${fmtUtc(now + 24 * 3600_000).slice(0, 10)}?`,
      source: "https://preprod.cardanoscan.io",
      fallbackSource: "https://preprod.cexplorer.io",
      eventTimeUtc: fmtUtc(now + 24 * 3600_000),
      voidRule: "Void if the explorers are unavailable or disagree about the height at that time.",
    }),
  },
];

export function fmtUtc(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}
