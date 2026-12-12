// The named sources the bots read, and the readers of their answers. The
// readers are plain functions on parsed JSON so they can be tested against
// recorded responses.

export type Reading = { value: number; url: string };
export type BlockReading = { height: number; time: number; url: string };

const asNumber = (v: unknown): number | undefined => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : undefined;
};

/** CoinGecko simple price: {"cardano":{"usd":0.12}} */
export function parseCoinGecko(json: unknown): number | undefined {
  return asNumber((json as { cardano?: { usd?: unknown } } | undefined)?.cardano?.usd);
}

/** Kraken public ticker: result.<pair>.c[0] is the last trade price. */
export function parseKraken(json: unknown): number | undefined {
  const body = json as { error?: unknown[]; result?: Record<string, { c?: unknown[] }> } | undefined;
  if (!body || (Array.isArray(body.error) && body.error.length > 0)) return undefined;
  const pair = Object.values(body.result ?? {})[0];
  return asNumber(pair?.c?.[0]);
}

/** Koios block by height: [] when the block does not exist yet. */
export function parseKoiosBlock(json: unknown): { height: number; time: number } | "missing" | undefined {
  if (!Array.isArray(json)) return undefined;
  if (json.length === 0) return "missing";
  const row = json[0] as { block_height?: unknown; block_time?: unknown };
  const height = asNumber(row.block_height);
  const time = asNumber(row.block_time);
  return height !== undefined && time !== undefined ? { height, time } : undefined;
}

/** Koios tip: the latest block's height. */
export function parseKoiosTip(json: unknown): number | undefined {
  return Array.isArray(json) ? asNumber((json[0] as { block_no?: unknown } | undefined)?.block_no) : undefined;
}

/** Blockfrost block by height. */
export function parseBlockfrostBlock(json: unknown): { height: number; time: number } | undefined {
  const b = json as { height?: unknown; time?: unknown } | undefined;
  const height = asNumber(b?.height);
  const time = asNumber(b?.time);
  return height !== undefined && time !== undefined ? { height, time } : undefined;
}

/** Whether the two prices agree to within the given share of the first. */
export function pricesAgree(a: number, b: number, share = 0.01): boolean {
  return Math.abs(a - b) <= a * share;
}

// ------------------------------------------------------------------ network

export type Fetch = (url: string, init?: { headers?: Record<string, string> }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export type Sources = {
  coingecko(): Promise<Reading | undefined>;
  kraken(): Promise<Reading | undefined>;
  koiosBlock(height: number): Promise<BlockReading | "missing" | undefined>;
  koiosTip(): Promise<number | undefined>;
  blockfrostBlock(height: number): Promise<BlockReading | "missing" | undefined>;
  blockfrostTip(): Promise<number | undefined>;
};

const COINGECKO = "https://api.coingecko.com/api/v3/simple/price?ids=cardano&vs_currencies=usd";
const KRAKEN = "https://api.kraken.com/0/public/Ticker?pair=ADAUSD";

export function liveSources(
  options: { network: "preprod" | "preview"; blockfrostKey?: string; koiosToken?: string; fetch?: Fetch } = { network: "preprod" },
): Sources {
  const get: Fetch = options.fetch ?? ((url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(15_000) }));
  const koios = `https://${options.network}.koios.rest/api/v1`;
  const blockfrost = `https://cardano-${options.network}.blockfrost.io/api/v0`;
  const json = async (url: string, headers?: Record<string, string>) => {
    try {
      let res = await get(url, headers ? { headers } : undefined);
      // over the token's request limit: the public tier still answers, under its own limit
      if (res.status === 429 && headers?.authorization !== undefined) res = await get(url);
      return res.ok || res.status === 404 ? { status: res.status, body: await res.json().catch(() => undefined) } : undefined;
    } catch {
      return undefined;
    }
  };
  const bfHeaders = options.blockfrostKey ? { project_id: options.blockfrostKey } : undefined;
  // a registered Koios token lifts the public tier's daily cap
  const koiosToken = options.koiosToken ?? process.env.KOIOS_TOKEN ?? "";
  const koiosHeaders = koiosToken ? { authorization: `Bearer ${koiosToken}` } : undefined;
  return {
    async coingecko() {
      const r = await json(COINGECKO);
      const value = r && parseCoinGecko(r.body);
      return value === undefined ? undefined : { value, url: COINGECKO };
    },
    async kraken() {
      const r = await json(KRAKEN);
      const value = r && parseKraken(r.body);
      return value === undefined ? undefined : { value, url: KRAKEN };
    },
    async koiosBlock(height) {
      const url = `${koios}/blocks?block_height=eq.${height}&select=block_height,block_time`;
      const r = await json(url, koiosHeaders);
      const block = r && parseKoiosBlock(r.body);
      return block === undefined || block === "missing" ? block : { ...block, url };
    },
    async koiosTip() {
      const r = await json(`${koios}/tip`, koiosHeaders);
      return r && parseKoiosTip(r.body);
    },
    async blockfrostBlock(height) {
      if (!bfHeaders) return undefined;
      const url = `${blockfrost}/blocks/${height}`;
      const r = await json(url, bfHeaders);
      if (r === undefined) return undefined;
      if (r.status === 404) return "missing";
      const block = parseBlockfrostBlock(r.body);
      return block === undefined ? undefined : { ...block, url };
    },
    async blockfrostTip() {
      if (!bfHeaders) return undefined;
      const r = await json(`${blockfrost}/blocks/latest`, bfHeaders);
      return r && parseBlockfrostBlock(r.body)?.height;
    },
  };
}

/**
 * The sources as one juror sees them: a juror that reads one price source
 * gets nothing from the other, so two jurors on two sources are two
 * independent readings of the same fact.
 */
export function pricesFrom(sources: Sources, price: "coingecko" | "kraken" | "both"): Sources {
  if (price === "both") return sources;
  return {
    ...sources,
    coingecko: price === "coingecko" ? sources.coingecko : async () => undefined,
    kraken: price === "kraken" ? sources.kraken : async () => undefined,
  };
}
