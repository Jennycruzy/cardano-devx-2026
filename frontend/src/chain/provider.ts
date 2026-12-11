import { BlockfrostProvider, KoiosProvider } from "@meshsdk/core";
import type { Provider } from "@off/context";

import { BLOCKFROST_KEY, KOIOS_TOKEN, KOIOS_URL } from "../config";

/** A transaction that touched an asset, oldest first. */
export type AssetTx = { hash: string; time: number };

export type ChainProvider = Provider & {
  /** The transactions that moved `unit`, oldest first; empty when the index can not say. */
  assetTxs(unit: string): Promise<AssetTx[]>;
};

// The off-chain builders ask "blocks/latest" for the chain's time. Koios names
// that call "tip", so it is translated here.
class Koios extends KoiosProvider {
  override async get(url: string): Promise<any> {
    if (url === "blocks/latest") {
      const tip = await super.get("tip");
      const row = Array.isArray(tip) ? tip[0] : tip;
      return { time: row.block_time, slot: row.abs_slot, height: row.block_no, hash: row.hash };
    }
    return super.get(url);
  }

  async assetTxs(unit: string): Promise<AssetTx[]> {
    const policy = unit.slice(0, 56);
    const name = unit.slice(56);
    const rows = await super.get(
      `asset_txs?_asset_policy=${policy}&_asset_name=${name}&_after_block_height=0&_history=false&order=block_time.asc`,
    );
    const txs: any[] = Array.isArray(rows) ? (rows[0]?.txs ?? rows) : [];
    return txs
      .map((t) => ({ hash: t.tx_hash as string, time: Number(t.block_time) * 1000 }))
      .sort((a, b) => a.time - b.time);
  }
}

class Blockfrost extends BlockfrostProvider {
  async assetTxs(unit: string): Promise<AssetTx[]> {
    const rows = await super.get(`assets/${unit}/transactions?order=asc&count=100`);
    return (rows as any[]).map((t) => ({ hash: t.tx_hash as string, time: Number(t.block_time) * 1000 }));
  }
}

export function makeProvider(): ChainProvider {
  if (BLOCKFROST_KEY) return new Blockfrost(BLOCKFROST_KEY) as unknown as ChainProvider;
  return new Koios(KOIOS_URL as never, KOIOS_TOKEN as never) as unknown as ChainProvider;
}

/** A provider for Node scripts, which are not bound by the browser's CORS rule: public Koios, by network name. */
export function makeDirectProvider(): ChainProvider {
  return new Koios("preprod" as never) as unknown as ChainProvider;
}
