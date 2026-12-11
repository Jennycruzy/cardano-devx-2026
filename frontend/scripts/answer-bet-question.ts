// The demo bot answers the bet question correctly, once its event time has come.
//   WALLETS_FILE=<json> npx vite-node scripts/answer-bet-question.ts <ids.json> <record.json>
import { readFileSync } from "node:fs";
import { answer, requireQuestion } from "@off/questions";
import { ctx, send, until, wallet } from "./lib";

const ids = JSON.parse(readFileSync(process.argv[2]!, "utf8"));
const bot = await wallet("demo-answerer");
await until((await requireQuestion(ctx, ids.betQuestion)).datum.question.eventTime + 20_000, "the bet question's event time");
await send((await answer(ctx, bot, ids.betQuestion, { answer: "yes", evidenceUrl: "https://example.org/demo-bot-right-answer" })).built, "bot-right-answer", process.argv[3]);
