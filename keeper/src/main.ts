// The keeper and the demo bots, run until stopped (or for one round, ONCE=1).

import { readConfig } from "./config.ts";
import { keeperRound } from "./keeper.ts";
import { answerBotRound, matchBotRound, questionBotRound, recycleRound, replayBotRound } from "./bots.ts";
import { runForever } from "./loop.ts";
import { connect } from "./runtime.ts";
import { liveSources } from "./sources.ts";

const log = (line: string) => console.log(`${new Date().toISOString()} ${line}`);

const config = readConfig();
const rt = await connect(config, log);
const sources = liveSources({ network: config.network, ...(config.blockfrostKey && { blockfrostKey: config.blockfrostKey }) });
log(`keeper up on ${config.network}: keeper ${rt.wallets.keeper.address}`);

let stopping = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => { stopping = true; });

const round = async () => {
  const kept = await keeperRound(rt, log);
  const results = [
    kept,
    await replayBotRound(rt, sources, log),
    await answerBotRound(rt, sources, log),
    await matchBotRound(rt, log),
    await questionBotRound(rt, sources, log, async () => {
      await replayBotRound(rt, sources, log);
      await matchBotRound(rt, log);
    }),
    await recycleRound(rt, log),
  ];
  if (config.once) stopping = true;
  return { transient: results.some((r) => r.transient), ...(kept.wakeInMs !== undefined && { wakeInMs: kept.wakeInMs }) };
};

await runForever(round, config.tickMs, { stop: () => stopping, log });
log("keeper stopped");
process.exit(0);
