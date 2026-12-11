import { TxBuilder } from "@meshsdk/core";
import { betMarket, type BetMarket } from "@off/bet";
import { PUBLIC_TIMING, protocolContext, type ProtocolContext } from "@off/context";
import { deriveScripts } from "@off/scripts";

import { NETWORK } from "../config";
import type { Deployment } from "./deployment";
import { makeProvider, type ChainProvider } from "./provider";

export type Protocol = {
  ctx: ProtocolContext;
  provider: ChainProvider;
  market: BetMarket | null;
  deployment: Deployment;
};

/** Wire the off-chain builders to a browser-safe provider for a deployment. */
export function makeProtocol(deployment: Deployment, provider: ChainProvider = makeProvider()): Protocol {
  const { record } = deployment;
  const builder = new TxBuilder({ network: NETWORK as "preprod", provider });
  const scripts = deriveScripts(record.params);
  const ctx = protocolContext({
    timing: PUBLIC_TIMING,
    builder,
    fetcher: provider,
    networkId: 0,
    params: record.params,
    scripts,
    refs: record.refs,
  });
  const market = deployment.bet ? betMarket(ctx, deployment.bet) : null;
  return { ctx, provider, market, deployment };
}
