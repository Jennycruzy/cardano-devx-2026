// One court run on the live test network, end to end, with the hosted keeper
// doing its part alone. A separate wallet challenges a demo bot's faked
// answer, opens the vote and votes for what the named source shows. Then it
// does nothing: the keeper's juror votes, the keeper closes the vote and
// counts it, and settles the question by the court. The run waits for the
// payout to the challenger and appends what happened, with every transaction
// and the court's timings, to deployments/preprod-court-runs.json.
//
//   WALLETS_FILE=<json with {challenger: {mnemonic}}> KOIOS_TOKEN=... npx tsx scripts/court-run.ts

import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { chainNow, protocolContext, PUBLIC_TIMING } from "../../off-chain/src/context.ts";
import { dispute, OPTION_OF } from "../../off-chain/src/court.ts";
import { acceptDraft, courtTokenUnit, createStakePosition, findCourtSettings, findPoll, findPositions, findVotes, phases, vote, type Position } from "../../off-chain/src/dao.ts";
import { decodeCourtSettings, decodeProposalDatum } from "../../off-chain/src/dao-data.ts";
import { createProvider, openWallet, output, TxBuilder, waitForTx, type BuiltTx } from "../../off-chain/src/node.ts";
import { keyHashOf, listQuestions, type QuestionUtxo } from "../../off-chain/src/questions.ts";
import { decodeRecord } from "../../off-chain/src/record.ts";
import { deriveScripts } from "../../off-chain/src/scripts.ts";
import { decide, isDemo, parseQuestion } from "../src/questions.ts";
import { liveSources } from "../src/sources.ts";

const NETWORK = "preprod" as const;
const root = resolve(import.meta.dirname, "../..");
const out = resolve(root, "deployments/preprod-court-runs.json");
const token = process.env.KOIOS_TOKEN ?? "";
const koios = `https://${NETWORK}.koios.rest/api/v1`;
const headers: Record<string, string> = { "content-type": "application/json", ...(token !== "" && { authorization: `Bearer ${token}` }) };

const provider = createProvider({ kind: "koios", network: NETWORK });
const builder = new TxBuilder({ network: NETWORK, provider });
const record = decodeRecord(readFileSync(resolve(root, "deployments", `${NETWORK}.json`), "utf8"));
const ctx = protocolContext({ timing: PUBLIC_TIMING, builder, fetcher: provider, networkId: 0, params: record.params, scripts: deriveScripts(record.params), refs: record.refs });
const phrases = JSON.parse(readFileSync(process.env.WALLETS_FILE ?? "", "utf8")) as Record<string, { mnemonic: string }>;
const wallet = await openWallet(provider, 0, phrases[process.env.CHALLENGER ?? "challenger"]!.mnemonic.trim().split(/\s+/));
const address = await wallet.getChangeAddress();
const keyHash = keyHashOf(address);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const iso = (ms: number) => new Date(ms).toISOString();
const say = (line: string) => console.log(`${new Date().toISOString().slice(11, 19)} ${line}`);

/** Try again on a busy API: Koios answers a burst with errors now and then. */
async function again<T>(job: () => Promise<T>, tries = 6): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await job();
    } catch (error) {
      const text = String((error as Error)?.message ?? error);
      if (i >= tries || !/XMLHttpRequest|429|50[234]|fetch failed|ECONNRESET|socket hang up|timed? ?out/i.test(text)) throw error;
      say(`busy API, trying again: ${text.slice(0, 120)}`);
      await sleep(5_000 * i);
    }
  }
}

async function send(built: BuiltTx, what: string): Promise<string> {
  await built.sign();
  await built.submit();
  await waitForTx(provider, built.txHash, address);
  say(`${what} ${built.txHash}`);
  return built.txHash;
}

async function post<T>(path: string, body: unknown): Promise<T> {
  for (let i = 0; ; i++) {
    const res = await fetch(`${koios}/${path}`, { method: "POST", headers, body: JSON.stringify(body) });
    if (res.ok) return (await res.json()) as T;
    if (i >= 5) throw new Error(`${path}: ${res.status}`);
    await sleep(3_000);
  }
}

async function get<T>(path: string): Promise<T> {
  for (let i = 0; ; i++) {
    const res = await fetch(`${koios}/${path}`, { headers });
    if (res.ok) return (await res.json()) as T;
    if (i >= 5) throw new Error(`${path}: ${res.status}`);
    await sleep(3_000);
  }
}

type TxInfo = { tx_hash: string; tx_timestamp: number; block_height: number; tx_block_index: number; outputs: { payment_addr: { bech32: string }; value: string }[] };
const txInfo = async (hashes: string[]) => post<TxInfo[]>("tx_info", { _tx_hashes: hashes, _inputs: false });

if (process.env.RECORD !== undefined) {
  // record a run that already ended: RECORD is the JSON of what the run knew
  await recordRun(JSON.parse(process.env.RECORD));
} else {
  await main();
}

async function main() {
// ------------------------------------------------------------ court stake

const settings = decodeCourtSettings((await findCourtSettings(ctx)).output.plutusData!);
const now0 = await chainNow(provider);
const isFree = (p: Position, at: number) => p.datum.locks.every((l) => l.unlockTime <= at);
let positions = (await findPositions(ctx, keyHash)).filter((p) => isFree(p, now0));
const unit = courtTokenUnit(ctx);
while (positions.length < 2) {
  // one position to back the challenge, one to vote with
  const utxos = await provider.fetchAddressUTxOs(address);
  const held = utxos.reduce((n, u) => n + BigInt(u.output.amount.find((a) => a.unit === unit)?.quantity ?? "0"), 0n);
  if (held < 300n) throw new Error(`the challenger holds ${held} court tokens; it needs 300 for each position it still lacks`);
  if (!utxos.some((u) => u.output.amount.length === 1 && BigInt(u.output.amount[0]!.quantity) >= 5_000_000n)) {
    await send(await again(() => ctx.builder.build([output({ address, value: { lovelace: 10_000_000n } })], { payer: wallet })), "prepare");
  }
  await send((await again(() => createStakePosition(ctx, wallet, 300n))).built, "lock-court-stake");
  positions = (await findPositions(ctx, keyHash)).filter((p) => isFree(p, now0));
}

// ------------------------------------------------- a faked answer to challenge

say(`challenger ${address}; waiting for a demo answer to challenge`);
let target: { q: QuestionUtxo; truth: "yes" | "no" | "void"; evidence: string } | undefined;
const sources = liveSources({ network: NETWORK, koiosToken: token });
while (target === undefined) {
  const now = await chainNow(provider);
  for (const q of await listQuestions(ctx)) {
    const s = q.datum.state;
    if (s.kind !== "answered" || !isDemo(q.datum.question.text)) continue;
    // enough of the challenge window left to challenge and open the vote
    if (s.at + q.datum.terms.answerWindow - now < 90_000) continue;
    const kind = parseQuestion(q.datum.question.text);
    const truth = kind && (await decide(kind, now, sources));
    if (truth === undefined || truth.verdict === s.answer) continue;
    target = { q, truth: truth.verdict, evidence: truth.evidenceUrl };
    break;
  }
  if (target === undefined) await sleep(20_000);
}
const { q } = target;
const answered = q.datum.state as { kind: "answered"; answer: "yes" | "no" | "void"; at: number };
say(`question ${q.id}: "${q.datum.question.text}" answered ${answered.answer}; the source shows ${target.truth}`);
const answerTx = q.utxo.input.txHash;

// ------------------------------------------------------ challenge and vote

const byStake = [...positions].sort((a, b) => (a.stake < b.stake ? -1 : 1));
const backing = byStake.find((p) => p.stake >= settings.thresholds.create)!;
const voting = byStake.filter((p) => p !== backing && p.stake >= settings.thresholds.vote).at(-1)!;
const challenged = await again(async () => dispute(ctx, wallet, q.id, backing, await chainNow(provider)));
const disputeTx = await send(challenged.built, "challenge");
const pollId = challenged.pollId;
let poll = await findPoll(ctx, pollId);
for (let i = 0; poll === undefined && i < 40; i++) {
  await sleep(3_000);
  poll = await findPoll(ctx, pollId);
}
if (poll === undefined) throw new Error("the poll did not appear");
let openTx: string | undefined;
if (poll.datum.status.kind === "Draft") {
  try {
    openTx = await send(await again(() => acceptDraft(ctx, wallet, poll!)), "open-the-vote");
  } catch (error) {
    say(`opening the vote: ${String((error as Error).message).slice(0, 200)} (the keeper may have opened it)`);
  }
}
for (let i = 0; i < 40; i++) {
  poll = await findPoll(ctx, pollId);
  if (poll?.datum.status.kind === "Voting") break;
  await sleep(3_000);
}
if (poll?.datum.status.kind !== "Voting") throw new Error("the vote did not open");
const { votingEnd, tallyEnd } = phases(poll.datum);
say(`voting ends ${iso(votingEnd)}, counting ends ${iso(tallyEnd)}`);
const { built: voteBuilt } = await again(async () => vote(ctx, wallet, poll!, voting, OPTION_OF[target.truth], await chainNow(provider)));
const voteTx = await send(voteBuilt, `vote-${target.truth}`);

// ---------------------------------------------- the keeper does the rest

const voteTxs = new Set<string>([voteTx]);
const deadline = tallyEnd + 15 * 60_000;
while (Date.now() < deadline) {
  if ((await chainNow(provider)) < votingEnd) {
    for (const v of await again(() => findVotes(ctx, pollId))) voteTxs.add(v.utxo.input.txHash);
  }
  const now = (await again(() => listQuestions(ctx))).find((x) => x.id === q.id);
  if (now !== undefined && now.datum.state.kind === "final") break;
  await sleep(10_000);
}
await recordRun({ questionId: q.id, text: q.datum.question.text, answered: answered.answer, truth: target.truth, evidence: target.evidence, answerTx, disputeTx, openTx, voteTx, otherVotes: [...voteTxs].filter((h) => h !== voteTx), challenger: address });
}

/** Read what the chain shows of one court run and append it to the record. */
async function recordRun(r: {
  questionId: string; text: string; answered: string; truth: string; evidence?: string; answerTx: string; disputeTx: string; openTx?: string; voteTx: string; otherVotes: string[]; challenger: string;
}) {
  const q = (await again(() => listQuestions(ctx))).find((x) => x.id === r.questionId);
  if (q === undefined || q.datum.state.kind !== "final") throw new Error(`question ${r.questionId} is not settled`);
  const finalTx = q.utxo.input.txHash;
  const verdict = (q.datum.state as { answer?: string }).answer;
  // the poll's token was minted by the challenge; its history names every court step
  const policy = ctx.scripts.proposal.hash;
  const [challenge] = await post<{ assets_minted?: { policy_id: string; asset_name: string }[] }[]>("tx_info", { _tx_hashes: [r.disputeTx], _assets: true });
  const pollId = challenge?.assets_minted?.find((a) => a.policy_id === policy)?.asset_name;
  if (pollId === undefined) throw new Error("the challenge minted no poll token");
  const history = await get<{ tx_hash: string }[]>(`asset_txs?_asset_policy=${policy}&_asset_name=${pollId}&_history=true`);
  const steps = (await txInfo(history.map((h) => h.tx_hash))).sort((a, b) => a.block_height - b.block_height || a.tx_block_index - b.tx_block_index);
  const settled = (await txInfo([finalTx]))[0]!;
  const court = steps.filter((t) => t.tx_hash !== r.disputeTx && t.tx_hash !== finalTx);
  // in block order: opening the vote, closing it, then each count
  const opened = r.openTx ?? court[0]?.tx_hash;
  const after = court.filter((t) => t.tx_hash !== opened);
  const [closing, ...counts] = after;
  const paid = settled.outputs.filter((o) => o.payment_addr.bech32 === r.challenger).reduce((n, o) => n + BigInt(o.value), 0n);
  const times = await courtTimes(pollId, closing?.tx_hash);
  const run = {
    question: { id: r.questionId, text: r.text, answered: r.answered, sourceShows: r.truth, ...(r.evidence && { evidence: r.evidence }) },
    challenger: r.challenger,
    transactions: {
      answer: r.answerTx,
      challenge: r.disputeTx,
      openTheVote: opened,
      challengerVote: r.voteTx,
      otherVotes: r.otherVotes,
      closeTheVote: closing?.tx_hash,
      count: counts.map((t) => t.tx_hash),
      settle: finalTx,
    },
    times: {
      votingEnd: times.votingEnd,
      closedInBlockAt: closing && iso(closing.tx_timestamp * 1000),
      countedInBlockAt: counts.map((t) => iso(t.tx_timestamp * 1000)),
      sameBlock: closing !== undefined && counts.every((t) => t.block_height === closing.block_height),
      countEnd: times.tallyEnd,
      settledInBlockAt: iso(settled.tx_timestamp * 1000),
    },
    verdict,
    paidToChallenger: `${Number(paid) / 1e6} ADA`,
    bond: `${Number(q.datum.terms.bond) / 1e6} ADA`,
  };
  console.log(JSON.stringify(run, null, 2));
  let saved: { network: string; runs: unknown[] } = { network: NETWORK, runs: [] };
  try {
    saved = JSON.parse(readFileSync(out, "utf8"));
  } catch {
    // the first run
  }
  saved.runs.push(run);
  writeFileSync(out, `${JSON.stringify(saved, null, 2)}\n`);
  if (verdict !== r.truth) throw new Error(`the court settled ${verdict}, not ${r.truth}`);
  if (paid <= 0n) throw new Error("the challenger was not paid");
  say(`settled ${verdict}; ${Number(paid) / 1e6} ADA to the challenger`);
}

/** The end of voting and of counting, from the poll's datum as the closing transaction left it. */
async function courtTimes(pollId: string, closingTx: string | undefined): Promise<{ votingEnd?: string; tallyEnd?: string }> {
  if (closingTx === undefined) return {};
  const utxos = await provider.fetchUTxOs(closingTx);
  const out = utxos.find((u) => u.output.amount.some((a) => a.unit === ctx.scripts.proposal.hash + pollId));
  if (out?.output.plutusData === undefined) return {};
  const ends = phases(decodeProposalDatum(out.output.plutusData));
  return { votingEnd: iso(ends.votingEnd), tallyEnd: iso(ends.tallyEnd) };
}
