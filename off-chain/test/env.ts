import type { BuiltTx, IFetcher, ISubmitter, MeshWallet, TxBuilder } from "@meshsdk/core";

/**
 * Where a scenario runs: the simulated chain (fast, every push) or a Yaci
 * devnet (CI). The scenarios only talk to this.
 */
export interface Env {
  kind: "sim" | "devnet";
  builder: TxBuilder;
  fetcher: IFetcher & ISubmitter;
  networkId: 0;
  /** A new wallet holding one output of each amount (lovelace). */
  newWallet(...lovelace: bigint[]): Promise<MeshWallet>;
  /** Sign, submit and wait until the transaction is on chain. */
  send(built: BuiltTx, step?: string): Promise<string>;
  /**
   * Send transactions built on each other's outputs together, the same signed bytes again until
   * all are in a block; fails when the chain passes `by` first.
   */
  sendTogether(built: BuiltTx[], by: number, step?: string): Promise<string[]>;
  /** Wait until the chain's time reaches `time` (POSIX ms). */
  waitUntil(time: number): Promise<void>;
  /** Every transaction sent so far, with its size and execution units. */
  log: { txHash: string; step: string; size: number; fee: bigint; mem: bigint; steps: bigint }[];
}
