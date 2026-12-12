// The connection, the deployment and the wallets, assembled once.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { betMarket, type BetMarket } from "../../off-chain/src/bet.ts";
import { PUBLIC_TIMING, protocolContext, type ProtocolContext } from "../../off-chain/src/context.ts";
import { createProvider, openWallet, TxBuilder, waitForTx, type BuiltTx, type ChainProvider, type MeshWallet } from "../../off-chain/src/node.ts";
import { decodeRecord } from "../../off-chain/src/record.ts";
import { deriveScripts } from "../../off-chain/src/scripts.ts";
import type { Config } from "./config.ts";

export type Wallet = { name: string; wallet: MeshWallet; address: string };

export type Runtime = {
  config: Config;
  provider: ChainProvider;
  ctx: ProtocolContext;
  market: BetMarket;
  wallets: { keeper: Wallet; asker?: Wallet; answerer?: Wallet; replay?: Wallet };
  /** The jurors' wallets, each with the price source it reads; the keeper's own wallet when none is set. */
  jurors: { wallet: Wallet; price: import("./config.ts").PriceSource }[];
  /** Sign, submit, wait until it is on chain and log one line with its hash. */
  send(who: Wallet, what: string, built: BuiltTx): Promise<string>;
};

export async function connect(config: Config, log: (line: string) => void): Promise<Runtime> {
  const provider = createProvider({ kind: "koios", network: config.network });
  const builder = new TxBuilder({ network: config.network, provider });
  const file = config.deploymentFile ?? resolve(import.meta.dirname, "../../deployments", `${config.network}.json`);
  const record = decodeRecord(readFileSync(file, "utf8"));
  const ctx = protocolContext({
    timing: PUBLIC_TIMING,
    builder,
    fetcher: provider,
    networkId: 0,
    params: record.params,
    scripts: deriveScripts(record.params),
    refs: record.refs,
  });
  if (record.bet === undefined) throw new Error("the deployment record names no bet fee");
  const market = betMarket(ctx, record.bet);

  // two bots that share one phrase share one wallet object, so they never spend an output the other just spent
  const opened = new Map<string, MeshWallet>();
  const open = async (name: string, phrase: string | undefined): Promise<Wallet | undefined> => {
    if (phrase === undefined) return undefined;
    const key = phrase.trim().split(/\s+/).join(" ");
    let wallet = opened.get(key);
    if (wallet === undefined) {
      wallet = await openWallet(provider, 0, key.split(" "));
      opened.set(key, wallet);
    }
    return { name, wallet, address: await wallet.getChangeAddress() };
  };
  const keeper = (await open("keeper", config.mnemonics.keeper))!;
  const wallets = {
    keeper,
    asker: await open("asker", config.mnemonics.asker),
    answerer: await open("answerer", config.mnemonics.answerer),
    replay: await open("replay", config.mnemonics.replay),
  };
  const jurors: Runtime["jurors"] = [];
  for (const j of config.jurors) jurors.push({ wallet: (await open(j.name, j.mnemonic))!, price: j.price });
  if (jurors.length === 0) jurors.push({ wallet: keeper, price: "both" });
  return {
    jurors,
    config,
    provider,
    ctx,
    market,
    wallets,
    async send(who, what, built) {
      await built.sign();
      await built.submit();
      await waitForTx(provider, built.txHash, who.address);
      log(`tx ${who.name} ${what} ${built.txHash}`);
      return built.txHash;
    },
  };
}
