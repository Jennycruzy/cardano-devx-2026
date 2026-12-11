// A second question to bet on, for a pair of fresh wallets. The demo bot answers it YES once its event time has come.
//   WALLETS_FILE=<json> npx vite-node scripts/seed-bet-question.ts <ids.json> <record.json>
import { readFileSync, writeFileSync } from "node:fs";
import { ask, answer, requireQuestion } from "@off/questions";
import { chainTime, ctx, send, until, wallet } from "./lib";
import { slotStart } from "@off/context";

const [file, record] = [process.argv[2]!, process.argv[3]!];
const asker = await wallet("deployer");
const bot = await wallet("demo-answerer");
const requester = (await ctx.builder.readPayer(asker)).changeAddress;
const t = await chainTime();
const at = (ms: number) => slotStart(ctx.builder, t + ms);
const q = await ask(ctx, asker, {
  text: "Is the grass green at noon on a sunny day?", source: "any window", voidRule: "void if there is no window", requester,
  reward: 70_000_000n, answerBy: at(2 * 3600_000), eventTime: at(8 * 60_000), cancelBy: at(3 * 60_000),
});
await send(q.built, "ask-second-bet-question", record);
const ids = JSON.parse(readFileSync(file, "utf8"));
writeFileSync(file, JSON.stringify({ ...ids, betQuestion2: q.id }));
console.log("id", q.id);
await until((await requireQuestion(ctx, q.id)).datum.question.eventTime + 20_000, "the event time");
await send((await answer(ctx, bot, q.id, { answer: "yes", evidenceUrl: "https://example.org/demo-bot-right-answer" })).built, "bot-right-answer-2", record);
