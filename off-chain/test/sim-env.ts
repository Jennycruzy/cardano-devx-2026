import { chainNow } from "../src/context.js";
import type { Env } from "./env.js";
import { SimChain } from "./sim.js";

export function simEnv(): Env & { sim: SimChain } {
  const sim = new SimChain();
  return {
    kind: "sim",
    sim,
    builder: sim.builder(),
    fetcher: sim,
    networkId: 0,
    async newWallet(...lovelace) {
      const wallet = sim.wallet();
      await wallet.init();
      sim.fund(await wallet.getChangeAddress(), ...lovelace);
      return wallet;
    },
    send: (built, step) => sim.send(built, step),
    async sendTogether(built, _by, step = "") {
      // one after another, each checked against its own validity interval
      const hashes: string[] = [];
      for (const [i, b] of built.entries()) hashes.push(await sim.send(b, `${step} ${i + 1}`));
      return hashes;
    },
    async waitUntil(time) {
      sim.advanceTo(time);
      void chainNow;
    },
    log: sim.log,
  };
}
