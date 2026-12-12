// The keeper and the demo bots, run until stopped (or for one round, ONCE=1).

import { readConfig } from "./config.ts";
import { keeperRound } from "./keeper.ts";
import { answerBotRound, jurorRound, matchBotRound, questionBotRound, recycleRound, replayBotRound } from "./bots.ts";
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

// The keeper's steps (counting votes, settling, paying out) run in their own loop with their own wallet, so
// they never wait behind the bots, whose rounds can take minutes when a batch of questions is asked.
const keeping = async () => {
  const kept = await keeperRound(rt, log);
  const juror = await jurorRound(rt, sources, log);
  if (config.once) stopping = true;
  return { transient: kept.transient || juror.transient, ...(kept.wakeInMs !== undefined && { wakeInMs: kept.wakeInMs }) };
};

const bots = async () => {
  // a wrong answer for visitors to challenge must go up on time, so the replay bot gets a turn after every other transaction
  const replay = () => replayBotRound(rt, sources, log);
  const results = [
    await replayBotRound(rt, sources, log),
    await answerBotRound(rt, sources, log, replay),
    await matchBotRound(rt, log, replay),
    await questionBotRound(rt, sources, log, async () => {
      await replay();
      await matchBotRound(rt, log, replay);
    }),
    await recycleRound(rt, log),
  ];
  return { transient: results.some((r) => r.transient) };
};

const options = { stop: () => stopping, log };
await Promise.all([runForever(keeping, config.tickMs, options), runForever(bots, config.tickMs, options)]);
log("keeper stopped");
process.exit(0);
