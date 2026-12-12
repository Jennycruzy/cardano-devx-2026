import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  liveSources,
  parseBlockfrostBlock,
  parseCoinGecko,
  parseKoiosBlock,
  parseKoiosTip,
  parseKraken,
  pricesAgree,
  pricesFrom,
  type Fetch,
} from "../src/sources.ts";

const fixture = (name: string): unknown => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));

describe("reading recorded answers", () => {
  it("CoinGecko: the price", () => {
    expect(parseCoinGecko(fixture("coingecko-price.json"))).toBe(0.123982);
  });

  it("Kraken: the last trade", () => {
    expect(parseKraken(fixture("kraken-ticker.json"))).toBe(0.124046);
  });

  it("Koios: a block by height", () => {
    expect(parseKoiosBlock(fixture("koios-block.json"))).toEqual({ height: 5514000, time: 1796936687 });
  });

  it("Koios: a block that does not exist yet", () => {
    expect(parseKoiosBlock(fixture("koios-block-missing.json"))).toBe("missing");
  });

  it("Koios: the tip", () => {
    expect(parseKoiosTip(fixture("koios-tip.json"))).toBe(5515044);
  });

  it("Blockfrost: a block by height", () => {
    expect(parseBlockfrostBlock(fixture("blockfrost-block.json"))).toEqual({ height: 5514000, time: 1796936687 });
  });
});

describe("answers that can not be read", () => {
  it("are nothing, never a guess", () => {
    expect(parseCoinGecko({})).toBeUndefined();
    expect(parseCoinGecko({ cardano: { usd: "x" } })).toBeUndefined();
    expect(parseCoinGecko({ cardano: { usd: 0 } })).toBeUndefined();
    expect(parseKraken({ error: ["EQuery:Unknown asset pair"], result: {} })).toBeUndefined();
    expect(parseKraken(undefined)).toBeUndefined();
    expect(parseKoiosBlock({ message: "error" })).toBeUndefined();
    expect(parseKoiosBlock([{ block_height: 1 }])).toBeUndefined();
    expect(parseKoiosTip([])).toBeUndefined();
    expect(parseBlockfrostBlock({ status_code: 404 })).toBeUndefined();
  });
});

describe("two prices", () => {
  it("agree within one percent", () => {
    expect(pricesAgree(0.1240, 0.1250)).toBe(true);
    expect(pricesAgree(0.1240, 0.1260)).toBe(false);
  });
});

describe("the live readers", () => {
  const answering = (table: Record<string, { status?: number; body: unknown }>): Fetch => async (url) => {
    const hit = Object.entries(table).find(([prefix]) => url.startsWith(prefix));
    if (!hit) throw new Error(`no route ${url}`);
    return { ok: (hit[1].status ?? 200) < 400, status: hit[1].status ?? 200, json: async () => hit[1].body };
  };

  it("read each source and name the url they asked", async () => {
    const sources = liveSources({
      network: "preprod",
      blockfrostKey: "k",
      fetch: answering({
        "https://api.coingecko.com": { body: fixture("coingecko-price.json") },
        "https://api.kraken.com": { body: fixture("kraken-ticker.json") },
        "https://preprod.koios.rest/api/v1/blocks": { body: fixture("koios-block.json") },
        "https://preprod.koios.rest/api/v1/tip": { body: fixture("koios-tip.json") },
        "https://cardano-preprod.blockfrost.io/api/v0/blocks/5514000": { body: fixture("blockfrost-block.json") },
      }),
    });
    expect((await sources.coingecko())?.value).toBe(0.123982);
    expect((await sources.kraken())?.value).toBe(0.124046);
    expect(await sources.koiosBlock(5514000)).toMatchObject({ height: 5514000, time: 1796936687 });
    expect(await sources.koiosTip()).toBe(5515044);
    expect(await sources.blockfrostBlock(5514000)).toMatchObject({ time: 1796936687 });
  });

  it("report a source that is down as nothing", async () => {
    const down: Fetch = async () => {
      throw new Error("fetch failed");
    };
    const sources = liveSources({ network: "preprod", fetch: down });
    expect(await sources.coingecko()).toBeUndefined();
    expect(await sources.koiosBlock(1)).toBeUndefined();
    expect(await sources.koiosTip()).toBeUndefined();
  });

  it("do not ask Blockfrost without a key", async () => {
    const sources = liveSources({ network: "preprod", fetch: async () => { throw new Error("no"); } });
    expect(await sources.blockfrostBlock(1)).toBeUndefined();
    expect(await sources.blockfrostTip()).toBeUndefined();
  });

  it("treat a 404 from Blockfrost as a block that is not there", async () => {
    const sources = liveSources({ network: "preprod", blockfrostKey: "k", fetch: answering({ "https://cardano-preprod": { status: 404, body: { status_code: 404 } } }) });
    expect(await sources.blockfrostBlock(9)).toBe("missing");
  });
});

describe("a juror's own price source", () => {
  const reading = (value: number) => async () => ({ value, url: "u" });
  const all = {
    coingecko: reading(0.5),
    kraken: reading(0.6),
    koiosBlock: async () => undefined,
    koiosTip: async () => undefined,
    blockfrostBlock: async () => undefined,
    blockfrostTip: async () => undefined,
  };
  it("reads only the source it names", async () => {
    expect(await pricesFrom(all, "coingecko").kraken()).toBeUndefined();
    expect((await pricesFrom(all, "coingecko").coingecko())?.value).toBe(0.5);
    expect(await pricesFrom(all, "kraken").coingecko()).toBeUndefined();
    expect((await pricesFrom(all, "kraken").kraken())?.value).toBe(0.6);
    expect(pricesFrom(all, "both")).toBe(all);
  });
});

describe("a Koios token over its limit", () => {
  it("is dropped for a retry on the public tier", async () => {
    const calls: (string | undefined)[] = [];
    const fetch: Fetch = async (_url, init) => {
      calls.push(init?.headers?.authorization);
      if (init?.headers?.authorization) return { ok: false, status: 429, json: async () => "Exceeded Tier Limit" };
      return { ok: true, status: 200, json: async () => [{ block_no: 42 }] };
    };
    expect(await liveSources({ network: "preprod", koiosToken: "t", fetch }).koiosTip()).toBe(42);
    expect(calls).toEqual(["Bearer t", undefined]);
  });
});
