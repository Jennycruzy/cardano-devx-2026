// Put two live questions on preprod for a walk through the app:
//   one to bet on, and one where the demo bot posts a wrong answer to challenge.
//   WALLETS_FILE=<json> npx vite-node scripts/seed-ui-run.ts <out.json> <record.json>
import { readFileSync, writeFileSync } from "node:fs";
import { ask, answer, requireQuestion } from "@off/questions";
import { chainTime, ctx, send, until, wallet } from "./lib";
import { slotStart } from "@off/context";

const [out, record] = [process.argv[2]!, process.argv[3]!];
const asker = await wallet("deployer");
const bot = await wallet("demo-answerer");
const requester = (await ctx.builder.readPayer(asker)).changeAddress;
const t = await chainTime();
const at = (ms: number) => slotStart(ctx.builder, t + ms);

const base = { source: "any window", voidRule: "void if there is no window", requester, reward: 70_000_000n, answerBy: at(2 * 3600_000) };
// with ONLY=replay, a fresh wrong answer is posted and the earlier bet question is kept
const only = process.env.ONLY === "replay";
const keep = only ? JSON.parse(readFileSync(out, "utf8")) : null;
const bets = only ? { id: keep.betQuestion } : await ask(ctx, asker, { ...base, text: "Is the sky blue at noon on a clear day?", eventTime: at(10 * 60_000), cancelBy: at(4 * 60_000) });
if (!only) await send((bets as Awaited<ReturnType<typeof ask>>).built, "ask-bet-question", record);
const fake = await ask(ctx, asker, { ...base, text: "Is the sky green at noon on a clear day?", eventTime: at(3 * 60_000), cancelBy: at(60_000) });
await send(fake.built, only ? "ask-replay-question-2" : "ask-replay-question", record);
writeFileSync(out, JSON.stringify({ betQuestion: bets.id, replayQuestion: fake.id }));
console.log("ids", bets.id, fake.id);

await until((await requireQuestion(ctx, fake.id)).datum.question.eventTime + 20_000, "the replay question's event time");
await send((await answer(ctx, bot, fake.id, { answer: "yes", evidenceUrl: "https://example.org/demo-bot-wrong-answer" })).built, only ? "bot-wrong-answer-2" : "bot-wrong-answer", record);
