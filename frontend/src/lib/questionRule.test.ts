import { describe, expect, it } from "vitest";
import { checkQuestion, fmtUtc, opinionWordsIn, parseUtc, TEMPLATES, type QuestionForm } from "./questionRule";

const now = Date.UTC(2026, 11, 11, 12, 0);
const good: QuestionForm = {
  text: "Is the ADA/USD price on CoinGecko above 0.50 at the time below?",
  source: "https://www.coingecko.com/en/coins/cardano",
  fallbackSource: "https://www.kraken.com/prices/cardano",
  eventTimeUtc: "2026-12-20 14:00",
  voidRule: "Void if either source is unavailable at that time.",
};

describe("question rule", () => {
  it("accepts a question with one source, a time, a fallback and a void rule", () => {
    const r = checkQuestion(good, now);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.eventTime).toBe(Date.UTC(2026, 11, 20, 14, 0));
      expect(r.source).toContain("fallback: https://www.kraken.com");
    }
  });

  it("accepts every template", () => {
    for (const t of TEMPLATES) expect(checkQuestion(t.make(now), now).ok).toBe(true);
  });

  const fails = (patch: Partial<QuestionForm>, field: keyof QuestionForm) => {
    const r = checkQuestion({ ...good, ...patch }, now);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors[field]).toBeTruthy();
  };

  it("refuses opinion words", () => {
    fails({ text: "Is ADA a good buy above 0.50 USD on CoinGecko next week?" }, "text");
    expect(opinionWordsIn("Will it probably rise 5%?")).toEqual(["probably"]);
  });
  it("refuses a question that is not yes or no, or has nothing to check", () => {
    fails({ text: "What is the ADA price on CoinGecko on that day" }, "text");
    fails({ text: "Is the ADA price on CoinGecko higher than before?" }, "text");
  });
  it("refuses a missing or unnamed source", () => {
    fails({ source: "" }, "source");
    fails({ source: "my friend told me" }, "source");
  });
  it("refuses posts and news as a source", () => {
    fails({ source: "https://x.com/someone/status/1" }, "source");
    fails({ fallbackSource: "https://news.example.com/story" }, "fallbackSource");
  });
  it("needs a fallback that differs from the source", () => {
    fails({ fallbackSource: "" }, "fallbackSource");
    fails({ fallbackSource: good.source + "/" }, "fallbackSource");
  });
  it("needs one exact UTC time at least ten minutes ahead", () => {
    fails({ eventTimeUtc: "tomorrow" }, "eventTimeUtc");
    fails({ eventTimeUtc: "2026-02-31 10:00" }, "eventTimeUtc");
    fails({ eventTimeUtc: "2026-12-11 12:05" }, "eventTimeUtc");
    expect(parseUtc("2026-12-20T14:00Z")).toBe(Date.UTC(2026, 11, 20, 14, 0));
  });
  it("needs an explicit void condition", () => {
    fails({ voidRule: "" }, "voidRule");
    fails({ voidRule: "We will work it out together later." }, "voidRule");
  });
  it("round-trips the time format", () => {
    expect(parseUtc(fmtUtc(now))).toBe(now);
  });
});
