// A scripted dispute on a live network: a wrong answer is challenged, the
// court votes, and the court's verdict settles the question. Every
// transaction hash is saved to deployments/<network>-court.json.
//
//   WALLETS_FILE=<json of mnemonics> npm run smoke-court
//
// Needs the wallets "deployer" (asks, disputes and votes: it holds the court
// token supply) and "demo-answerer" (answers wrongly).

import { dispute, finaliseByCourt, OPTION_OF } from "../src/court.js";
import { acceptDraft, createStakePositions, endVoting, findPoll, findPositions, findVotes, phases, tally, vote } from "../src/dao.js";
import { chainNow, slotStart } from "../src/context.js";
import { answer, ask, keyHashOf, payerAddress, requireQuestion } from "../src/questions.js";
import { builder, ctx, provider, recorder, until, wallet } from "./live.js";

const asker = await wallet("deployer");
const answerer = await wallet("demo-answerer");
const judge = asker; // holds the whole court token supply, so it can stake
const { send } = recorder("court");

const judgeAddress = await payerAddress(ctx, judge);

const now = await chainNow(provider);
const asked = await ask(ctx, asker, {
  text: "Is the sky green at noon on a clear day?",
  source: "any window",
  eventTime: slotStart(builder, now + 120_000),
  cancelBy: slotStart(builder, now + 60_000),
  voidRule: "void if there is no window",
  requester: await payerAddress(ctx, asker),
  reward: 100_000_000n,
  answerBy: slotStart(builder, now + 3_600_000),
});
await send("ask", asked.built, asker);
const id = asked.id;
console.log(`question ${id}`);

await until((await requireQuestion(ctx, id)).datum.question.eventTime + 20_000, "the event time");
await send("answer-wrong", (await answer(ctx, answerer, id, { answer: "yes", evidenceUrl: "https://example.org/wrong" })).built, answerer);

await createStakePositions(ctx, judge, [100n, 200n], async (built) => {
  await send(`stake-position-${built.txHash.slice(0, 6)}`, built, judge);
});
const held = await findPositions(ctx, keyHashOf(judgeAddress));
const small = held.find((p) => p.stake === 100n) ?? held[0]!;
const large = held.find((p) => p.stake === 200n) ?? held[1]!;

const disputed = await dispute(ctx, judge, id, small);
await send("dispute", disputed.built, judge);
const pollId = disputed.pollId;
const pollOf = async () => {
  const poll = await findPoll(ctx, pollId);
  if (!poll) throw new Error(`poll ${pollId} not found`);
  return poll;
};

await send("accept-draft", await acceptDraft(ctx, judge, await pollOf()), judge);
const voted = await vote(ctx, judge, await pollOf(), large, OPTION_OF.no);
await send("vote-no", voted.built, judge);

const poll = await pollOf();
await until(phases(poll.datum).votingEnd + 10_000, "the voting stage to end");
await send("end-voting", await endVoting(ctx, judge, await pollOf()), judge);
await send("tally", await tally(ctx, judge, await pollOf(), await findVotes(ctx, pollId)), judge);

await until(phases(poll.datum).tallyEnd + 10_000, "the tally stage to end");
const finalised = await finaliseByCourt(ctx, judge, id);
await send("finalise-by-court", finalised.built, judge);
console.log(`the court decided: ${finalised.verdict}`);
