import {
  type BuiltTx,
  CachedFetcher,
  customNetwork,
  MeshWallet,
  TxBuilder,
  YaciProvider,
} from "@meshsdk/core";

import type { Env } from "./env.js";

// The same scenarios against a Yaci DevKit devnet: its Blockfrost-compatible
// indexer, its faucet, its one-second slots.

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const STORE_URL = (process.env.INDEXER_URL ?? "").trim();
export const ADMIN_URL = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();

type Tip = { slot: number; time: number };

async function tip(): Promise<Tip> {
  const res = await fetch(`${STORE_URL}blocks/latest`);
  if (!res.ok) throw new Error(`blocks/latest failed: ${res.status}`);
  const b = (await res.json()) as Tip;
  return { slot: b.slot, time: b.time };
}

function describeError(err: unknown): string {
  const e = err as { response?: { data?: unknown }; message?: unknown };
  if (e?.response?.data !== undefined) {
    const d = e.response.data;
    return typeof d === "string" ? d : JSON.stringify(d);
  }
  const causes: string[] = [];
  for (let c = (err as { cause?: unknown })?.cause, n = 0; c !== undefined && n < 4; n++) {
    const x = c as { message?: unknown; cause?: unknown; response?: { data?: unknown } };
    causes.push(x.response?.data !== undefined ? JSON.stringify(x.response.data) : String(x.message ?? c));
    c = x.cause;
  }
  return [String(e?.message ?? err), ...causes].join(" | caused by: ");
}

let costModels: Promise<[number[], number[], number[]]> | null = null;
function fetchCostModels(): Promise<[number[], number[], number[]]> {
  costModels ??= (async () => {
    const res = await fetch(`${STORE_URL}epochs/latest/parameters`);
    if (!res.ok) throw new Error(`fetchCostModels: HTTP ${res.status}`);
    const data = (await res.json()) as {
      cost_models_raw?: { PlutusV1: number[]; PlutusV2: number[]; PlutusV3: number[] };
      cost_models?: Record<string, Record<string, number>>;
    };
    const raw = data.cost_models_raw;
    if (raw?.PlutusV1 && raw.PlutusV2 && raw.PlutusV3) return [raw.PlutusV1, raw.PlutusV2, raw.PlutusV3];
    const m = data.cost_models;
    if (!m?.PlutusV1 || !m.PlutusV2 || !m.PlutusV3) throw new Error("the devnet reports no cost models");
    const list = (model: Record<string, number>) =>
      Object.entries(model)
        .sort(([a], [b]) => Number(a) - Number(b))
        .map(([, value]) => value);
    return [list(m.PlutusV1), list(m.PlutusV2), list(m.PlutusV3)];
  })();
  return costModels;
}

/** A Yaci provider that reports ledger rejections in full and takes any 2xx on submit. */
function makeProvider(): YaciProvider {
  const provider = new YaciProvider(STORE_URL, ADMIN_URL);
  const patch = provider as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
  // YaciProvider has no cost models; read the live ones so the script data hash matches.
  patch.fetchCostModels = fetchCostModels;
  patch.submitTx = async (...args: unknown[]) => {
    const res = await fetch(`${STORE_URL}tx/submit`, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: args[0] as string,
    });
    const body = await res.text();
    if (!res.ok) throw new Error(`submitTx rejected: HTTP ${res.status}: ${body}`);
    try {
      return JSON.parse(body) as string;
    } catch {
      return body;
    }
  };
  return provider;
}

async function waitForTx(provider: YaciProvider, txHash: string, timeoutMs = 90_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if ((await provider.fetchUTxOs(txHash)).length > 0) return;
    } catch {
      // not indexed yet
    }
    await sleep(1000);
  }
  throw new Error(`tx ${txHash} not on chain within ${timeoutMs}ms`);
}

let faucetTail: Promise<unknown> = Promise.resolve();
/** Run faucet calls one after another. */
function faucetLine<T>(job: () => Promise<T>): Promise<T> {
  const run = faucetTail.then(job, job);
  faucetTail = run.catch(() => undefined);
  return run;
}

export async function devnetEnv(): Promise<Env> {
  const provider = makeProvider();
  const t = await tip();
  const builder = new TxBuilder({
    network: customNetwork({
      networkId: 0,
      systemStart: t.time * 1000 - t.slot * 1000,
      slotLengthMs: 1000,
      epochLength: 432_000,
    }),
    provider,
  });
  const log: Env["log"] = [];

  return {
    kind: "devnet",
    builder,
    fetcher: provider,
    networkId: 0,
    async newWallet(...lovelace) {
      const brewed = MeshWallet.brew();
      const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
      const wallet = new MeshWallet({
        networkId: 0,
        fetcher: provider,
        submitter: provider,
        key: { type: "mnemonic", words },
      });
      await wallet.init();
      const address = await wallet.getChangeAddress();
      for (const amount of lovelace) {
        // the faucet spends its own change, so one topup at a time, for everyone
        await faucetLine(async () => {
          for (let attempt = 1; ; attempt++) {
            try {
              // the faucet counts in ADA
              await provider.addressTopup(address, String(amount / 1_000_000n));
              console.log(`topup ${amount / 1_000_000n} ADA ok`);
              break;
            } catch (err) {
              console.log(`topup ${amount / 1_000_000n} ADA failed (try ${attempt}): ${String(err).slice(0, 200)}`);
              if (attempt >= 8) throw err;
              await sleep(1500 * attempt);
            }
          }
          await sleep(500);
        });
      }
      const deadline = Date.now() + 60_000;
      while ((await provider.fetchAddressUTxOs(address)).length < lovelace.length) {
        if (Date.now() > deadline) throw new Error(`${address} never received its funds`);
        await sleep(1000);
      }
      CachedFetcher.wrap(provider).clearVolatile();
      return wallet;
    },
    async send(built: BuiltTx, step = "") {
      try {
        await built.sign();
        await built.submit();
      } catch (err) {
        throw new Error(`${step || "transaction"}: ${describeError(err)}`);
      }
      await waitForTx(provider, built.txHash);
      CachedFetcher.wrap(provider).clearVolatile();
      const ex = built.exUnits as { mem: bigint | number; steps: bigint | number } | undefined;
      log.push({
        txHash: built.txHash,
        step,
        size: built.tx.length / 2,
        fee: BigInt(built.fee as bigint | number),
        mem: BigInt(ex?.mem ?? 0),
        steps: BigInt(ex?.steps ?? 0),
      });
      return built.txHash;
    },
    async waitUntil(time) {
      const deadline = Date.now() + 180_000;
      while (Date.now() < deadline) {
        if ((await tip()).time * 1000 >= time) return;
        await sleep(500);
      }
      throw new Error(`the devnet did not reach ${time} in time`);
    },
    log,
  };
}
