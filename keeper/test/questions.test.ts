import { describe, expect, it } from "vitest";

import { checkQuestion, fmtUtc, opinionWordsIn } from "../../frontend/src/lib/questionRule.ts";
import {
  blockText,
  decide,
  DEMO_PREFIX,
  formFor,
  isDemo,
  minuteAfter,
  parseQuestion,
  priceText,
  sideFor,
  wrongVerdict,
} from "../src/questions.ts";
import type { Sources } from "../src/sources.ts";

const NOW = Date.UTC(2026, 11, 12, 10, 0, 0);
const EVENT = Date.UTC(2026, 11, 12, 11, 0, 0);

describe("the questions written by the bots", () => {
  it("pass the question rule", () => {
    const price = formFor({ kind: "price", threshold: 0.124, eventTime: EVENT }, NOW);
    expect(price.eventTime).toBe(EVENT);
    expect(price.source).toContain("coingecko.com");
    expect(price.source).toContain("fallback: https://www.kraken.com");
    expect(price.voidRule).toMatch(/unavailable/);
    const block = formFor({ kind: "block", height: 5_515_100, eventTime: EVENT }, NOW);
    expect(block.source).toBe("https://preprod.koios.rest/api/v1/blocks?block_height=eq.5515100 | fallback: Blockfrost");
  });

  it("hold no opinion word", () => {
    expect(opinionWordsIn(priceText(0.124, EVENT))).toEqual([]);
    expect(opinionWordsIn(blockText(5_515_100, EVENT))).toEqual([]);
  });

  it("are refused by the rule when due too soon", () => {
    expect(() => formFor({ kind: "price", threshold: 0.124, eventTime: NOW + 5 * 60_000 }, NOW)).toThrow(/question rule/);
  });

  it("carry the demo prefix only when asked, and it still passes the rule", () => {
    const demo = formFor({ kind: "block", height: 5_515_100, eventTime: EVENT }, NOW, true);
    expect(demo.text.startsWith(DEMO_PREFIX)).toBe(true);
    expect(isDemo(demo.text)).toBe(true);
    expect(isDemo(formFor({ kind: "block", height: 1, eventTime: EVENT }, NOW).text)).toBe(false);
    expect(checkQuestion({ text: demo.text, source: "https://preprod.koios.rest", fallbackSource: "Blockfrost", eventTimeUtc: fmtUtc(EVENT), voidRule: "Void if Koios and Blockfrost are unavailable." }, NOW).ok).toBe(true);
  });
});

describe("reading a question back", () => {
  it("gets what a price question asks", () => {
    expect(parseQuestion(priceText(0.1235, EVENT))).toEqual({ kind: "price", threshold: 0.1235, eventTime: EVENT });
  });

  it("gets what a block question asks, demo or not", () => {
    expect(parseQuestion(blockText(5_515_100, EVENT))).toEqual({ kind: "block", height: 5_515_100, eventTime: EVENT });
    expect(parseQuestion(DEMO_PREFIX + blockText(5_515_100, EVENT))).toEqual({ kind: "block", height: 5_515_100, eventTime: EVENT });
  });

  it("leaves every other question alone", () => {
    expect(parseQuestion("Is the ADA/USD price on CoinGecko above 0.50 at the time below?")).toBeUndefined();
    expect(parseQuestion("Will it rain?")).toBeUndefined();
    expect(parseQuestion(priceText(0.1235, EVENT).replace("2026-12-12", "2026-02-31"))).toBeUndefined();
  });
});

describe("the side of an offer", () => {
  it("is fixed by the question id", () => {
    expect(sideFor("aa")).toBe(sideFor("aa"));
    expect(new Set([sideFor("00"), sideFor("01")]).size).toBe(2);
  });

  it("whole minutes", () => {
    expect(minuteAfter(NOW + 1)).toBe(NOW + 60_000);
    expect(minuteAfter(NOW)).toBe(NOW);
  });
});

const sources = (over: Partial<Sources>): Sources => ({
  coingecko: async () => undefined,
  kraken: async () => undefined,
  koiosBlock: async () => undefined,
  koiosTip: async () => undefined,
  blockfrostBlock: async () => undefined,
  blockfrostTip: async () => undefined,
  ...over,
});

describe("answering from the named sources", () => {
  const price = { kind: "price", threshold: 0.124, eventTime: EVENT } as const;
  const at = EVENT + 60_000;

  it("says nothing before the event time", async () => {
    expect(await decide(price, EVENT - 1, sources({ coingecko: async () => ({ value: 0.2, url: "u" }) }))).toBeUndefined();
  });

  it("answers yes at or above the threshold and no below it", async () => {
    const gecko = (value: number) => sources({ coingecko: async () => ({ value, url: "https://g" }), kraken: async () => ({ value, url: "https://k" }) });
    expect((await decide(price, at, gecko(0.124)))?.verdict).toBe("yes");
    expect((await decide(price, at, gecko(0.1239)))?.verdict).toBe("no");
  });

  it("puts what it saw in the evidence", async () => {
    const d = await decide(price, at, sources({ coingecko: async () => ({ value: 0.13, url: "https://g/p" }) }));
    expect(d?.evidenceUrl).toBe("https://g/p#price=0.13");
  });

  it("answers void when the two sources differ by more than one percent", async () => {
    const d = await decide(price, at, sources({ coingecko: async () => ({ value: 0.124, url: "g" }), kraken: async () => ({ value: 0.13, url: "k" }) }));
    expect(d?.verdict).toBe("void");
  });

  it("uses the fallback source alone when the first is down", async () => {
    expect((await decide(price, at, sources({ kraken: async () => ({ value: 0.2, url: "k" }) })))?.verdict).toBe("yes");
  });

  it("waits when neither source answers, and when a live price is too old to stand for the time", async () => {
    expect(await decide(price, at, sources({}))).toBeUndefined();
    expect(await decide(price, EVENT + 6 * 60_000, sources({ coingecko: async () => ({ value: 0.2, url: "g" }) }))).toBeUndefined();
  });

  const block = { kind: "block", height: 5_515_100, eventTime: EVENT } as const;

  it("block: yes when the block was made by the time, no when after", async () => {
    const made = (seconds: number) => sources({ koiosBlock: async () => ({ height: 5_515_100, time: seconds, url: "https://koios/b" }) });
    expect((await decide(block, at, made(EVENT / 1000)))?.verdict).toBe("yes");
    expect((await decide(block, at, made(EVENT / 1000 + 1)))?.verdict).toBe("no");
  });

  it("block: no when it does not exist yet and the tip is below it", async () => {
    const d = await decide(block, at, sources({ koiosBlock: async () => "missing", koiosTip: async () => 5_515_090 }));
    expect(d?.verdict).toBe("no");
  });

  it("block: does not call a missing block 'no' when the tip can not be read", async () => {
    expect(await decide(block, at, sources({ koiosBlock: async () => "missing" }))).toBeUndefined();
  });

  it("block: falls back to Blockfrost when Koios is down", async () => {
    const d = await decide(block, at, sources({ blockfrostBlock: async () => ({ height: 5_515_100, time: EVENT / 1000 - 5, url: "https://bf/b" }) }));
    expect(d).toEqual({ verdict: "yes", evidenceUrl: `https://bf/b#time=${EVENT / 1000 - 5}` });
  });
});

describe("the replay bot's mistake", () => {
  it("is the opposite of a yes or no and nothing for a void", () => {
    expect(wrongVerdict("yes")).toBe("no");
    expect(wrongVerdict("no")).toBe("yes");
    expect(wrongVerdict("void")).toBeUndefined();
  });
});
