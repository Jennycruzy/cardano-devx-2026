import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { questionUnit, type QuestionUtxo } from "@off/questions";
import { findVotes, type Poll } from "@off/dao";
import { settle, refund } from "../app/bets";
import { useWallet } from "../app/state";
import { Gate } from "../components/Data";
import { QuestionActions } from "../components/QuestionActions";
import { chipKind } from "../components/QuestionCard";
import { Act, Chip, Empty, Ring, TxLink, useToast } from "../components/ui";
import { betsOn, pollOf, type Snapshot } from "../chain/snapshot";
import type { Protocol } from "../chain/protocol";
import type { AssetTx } from "../chain/provider";
import { tokenUrl } from "../config";
import { courtDecisionTx, openedVoteTx, pollHistory, voteKey } from "../chain/court";
import { ada, short, utc } from "../lib/format";
import { deadlineOf, PHASE_LABEL, phaseOf, type Phase } from "../lib/phase";
import { timelineOf } from "../lib/timeline";

export default function QuestionPage() {
  const { id = "" } = useParams();
  return (
    <>
      <p><Link to="/app">All questions</Link></p>
      <Gate>
        {({ protocol, snapshot, now }) => {
          const q = snapshot.questions.find((x) => x.id === id);
          if (!q) return <Empty title="No such question"><p className="muted">It may not be indexed yet. It appears here within a minute of being asked.</p></Empty>;
          return <View q={q} protocol={protocol} snapshot={snapshot} now={now} />;
        }}
      </Gate>
    </>
  );
}

export function useTxHistory(protocol: Protocol, id: string, refreshKey: string) {
  const [txs, setTxs] = useState<AssetTx[]>([]);
  useEffect(() => {
    let live = true;
    protocol.provider.assetTxs(questionUnit(protocol.ctx, id)).then((t) => live && setTxs(t)).catch(() => undefined);
    return () => { live = false; };
  }, [protocol, id, refreshKey]);
  return txs;
}

/** The links a court step shows besides the decision: the transaction that opened the vote, and this browser's own vote. */
function useCourtLinks(protocol: Protocol, challenge: string | undefined, poll: Poll | undefined, keyHash: string | undefined, refreshKey: string) {
  const [links, setLinks] = useState<{ opened?: string; mine?: string }>({});
  useEffect(() => {
    let live = true;
    if (!challenge) return;
    (async () => {
      const h = await pollHistory(protocol, challenge);
      if (!h) return;
      // a poll still in its draft has not opened its vote
      const opened = poll?.datum.status.kind === "Draft" ? undefined : openedVoteTx(h.hashes, challenge);
      let mine: string | undefined;
      try {
        mine = localStorage.getItem(voteKey(h.pollId)) ?? undefined;
      } catch {
        mine = undefined;
      }
      if (!mine && keyHash) {
        const votes = await findVotes(protocol.ctx, h.pollId).catch(() => []);
        mine = votes.find((v) => v.datum.stakeOwner.kind === "key" && v.datum.stakeOwner.hash === keyHash)?.utxo.input.txHash;
      }
      if (live) setLinks({ opened, mine });
    })().catch(() => undefined);
    return () => { live = false; };
  }, [protocol, challenge, poll, keyHash, refreshKey]);
  return links;
}

function useCourtTx(protocol: Protocol, txs: AssetTx[], settled: boolean) {
  const [hash, setHash] = useState<string | undefined>();
  const challenge = txs[2]?.hash;
  const final = txs[3]?.hash;
  useEffect(() => {
    let live = true;
    if (!settled || !challenge || !final) return;
    courtDecisionTx(protocol, challenge, final).then((h) => live && setHash(h ?? final)).catch(() => live && setHash(final));
    return () => { live = false; };
  }, [protocol, settled, challenge, final]);
  return hash;
}

function View({ q, protocol, snapshot, now }: { q: QuestionUtxo; protocol: Protocol; snapshot: Snapshot; now: number }) {
  const { datum } = q;
  const { question, terms, state } = datum;
  const poll = pollOf(snapshot, q);
  const phase = phaseOf(datum, poll, snapshot.chainTime);
  const dl = deadlineOf(datum, poll, phase, now);
  const txs = useTxHistory(protocol, q.id, state.kind + q.utxo.input.txHash);
  const steps = timelineOf(state);
  const courtTx = useCourtTx(protocol, txs, state.kind === "final" && state.how === "court");
  const signer = useWallet().signer;
  const courtRan = state.kind === "disputed" || (state.kind === "final" && state.how === "court");
  const courtLinks = useCourtLinks(protocol, courtRan ? txs[2]?.hash : undefined, poll, signer?.keyHash, state.kind + q.utxo.input.txHash + (poll?.utxo.input.txHash ?? ""));
  const hashFor = (i: number | undefined) => (i === undefined ? undefined : txs[i]?.hash);
  // when the index lists fewer transactions than steps, the last one is the question's own output
  const current = q.utxo.input.txHash;
  const bets = betsOn(snapshot, q.id);

  return (
    <div className="cols">
      <div className="stack">
        <div className="panel">
          <div className="row spread" style={{ alignItems: "flex-start", flexWrap: "nowrap" }}>
            <div>
              <div className="row" style={{ marginBottom: 10 }}>
                <Chip kind={chipKind(phase)}>{PHASE_LABEL[phase]}</Chip>
                {state.kind === "final" && <Chip kind={state.answer === "void" ? "void" : state.answer === "yes" ? "live" : "bad"}>Result: {state.answer.toUpperCase()}</Chip>}
              </div>
              <h1 style={{ fontSize: "clamp(1.4rem,3vw,2rem)" }}>{question.text}</h1>
            </div>
            {dl && <div style={{ textAlign: "center" }}><Ring big remaining={dl.at - now} total={dl.total} /><div className="small muted">{dl.label}</div></div>}
          </div>
          <dl className="facts">
            <dt>Source</dt><dd>{question.source}</dd>
            <dt>Settles at</dt><dd>{utc(question.eventTime)}</dd>
            <dt>Void if</dt><dd>{question.voidRule.replace(/^void if\s*/i, "")}</dd>
            <dt>Answer due by</dt><dd>{utc(question.answerBy)}</dd>
            <dt>Bond</dt><dd>{ada(terms.bond)} from the answerer, matched by any challenger</dd>
            <dt>Largest bet</dt><dd>{ada((terms.bond * BigInt(terms.maxBetPerBondBps)) / 10_000n)} each side ({terms.maxBetPerBondBps / 100}% of the bond)</dd>
            <dt>Reward</dt><dd>{ada(question.reward)} for a correct answer</dd>
            <dt>Question token</dt><dd><a href={tokenUrl(questionUnit(protocol.ctx, q.id))} target="_blank" rel="noreferrer" className="mono">{short(q.id, 10)}</a></dd>
            {"evidenceUrl" in state && state.evidenceUrl && (<><dt>Evidence</dt><dd><a href={state.evidenceUrl} target="_blank" rel="noreferrer">{state.evidenceUrl}</a></dd></>)}
          </dl>
        </div>

        <div className="panel">
          <h3>What happened</h3>
          <ol className="timeline">
            {steps.map((s) => {
              const hash = s.key === "court" ? courtTx
                : hashFor(s.txIndex) ?? (s.status === "now" ? current : s.key === "final" && s.status === "done" ? txs.at(-1)?.hash ?? current : undefined);
              return (
                <li key={s.key} className={s.status === "skip" ? "skip" : s.status}>
                  <span className="dot" />
                  <b>{s.title}{s.key === "answered" && (state.kind === "answered" || state.kind === "disputed") ? `: ${state.answer.toUpperCase()}` : ""}</b>
                  {s.detail && <span className="small muted">{s.detail}</span>}
                  {s.key === "court" && poll && <CourtLine poll={poll} protocol={protocol} phase={phase} />}
                  {s.key === "court" && courtLinks.opened && <div className="small">Vote opened <TxLink hash={courtLinks.opened} /></div>}
                  {s.key === "court" && courtLinks.mine && <div className="small">Your vote <TxLink hash={courtLinks.mine} /></div>}
                  {hash && s.status !== "todo" && s.status !== "skip" && <div className="small">Transaction <TxLink hash={hash} /></div>}
                  {s.key === "final" && state.kind === "final" && <div className="small muted">{howText(state.how)}</div>}
                </li>
              );
            })}
          </ol>
        </div>

        {bets.some((b) => b.datum.kind === "matched") && <MatchedBets bets={bets} q={q} protocol={protocol} now={now} />}
      </div>
      <QuestionActions q={q} poll={poll} snapshot={snapshot} protocol={protocol} now={now} />
    </div>
  );
}

const howText = (how: string) =>
  how === "unchallenged" ? "Settled with no challenge: the answerer got the bond back and the reward."
  : how === "court" ? "Settled by the court: the right side took both bonds."
  : how === "expired" ? "The court gave no result, so the question is void and both bonds went to the sink."
  : "Taken back by the asker.";

/** One sentence on where the court is, agreeing with the page's header. */
const courtText = (status: string, phase: Phase) =>
  phase === "court-endable" ? "Votes are in; the vote is closed and counted next."
  : phase === "court-tally" ? "The vote is closed. Votes are being counted."
  : phase === "court-closable" ? "The count window has ended."
  : status === "Draft" ? "Court is reading the challenge."
  : status === "Voting" ? "Court is taking votes."
  : "Court is counting.";

function CourtLine({ poll, protocol, phase }: { poll: Poll; protocol: Protocol; phase: Phase }) {
  const [counts, setCounts] = useState<bigint[] | null>(null);
  useEffect(() => {
    let live = true;
    findVotes(protocol.ctx, poll.id).then((vs) => {
      const c = [0n, 0n, 0n];
      for (const v of vs) c[v.datum.votedOption] = (c[v.datum.votedOption] ?? 0n) + v.datum.stake;
      if (live) setCounts(c);
    }).catch(() => undefined);
    return () => { live = false; };
  }, [poll, protocol]);
  const s = poll.datum.status;
  const tallied = s.kind === "Tally" ? s.votes : null;
  const shown = tallied && tallied.some((x) => x > 0n) ? tallied : counts;
  return (
    <div className="small">
      <span className="muted">{courtText(s.kind, phase)} </span>
      {shown && <span>Votes (stake): YES {shown[0]?.toString()}, NO {shown[1]?.toString()}, VOID {shown[2]?.toString()}</span>}
    </div>
  );
}

function MatchedBets({ bets, q, protocol, now }: { bets: Snapshot["bets"]; q: QuestionUtxo; protocol: Protocol; now: number }) {
  const w = useWallet();
  const say = useToast();
  const matched = bets.filter((b) => b.datum.kind === "matched");
  const final = q.datum.state.kind === "final";
  return (
    <div className="panel">
      <h3>Matched bets</h3>
      <table>
        <thead><tr><th>Maker side</th><th>Each side put in</th><th /></tr></thead>
        <tbody>
          {matched.map((b) => {
            const d = b.datum as Extract<typeof b.datum, { kind: "matched" }>;
            return (
              <tr key={b.utxo.input.txHash + b.utxo.input.outputIndex}>
                <td><Chip kind={d.makerSide === "yes" ? "live" : "bad"}>{d.makerSide.toUpperCase()}</Chip> <span className="small muted">{short(d.maker, 6)} vs {short(d.taker, 6)}</span></td>
                <td>{ada(d.stake)}</td>
                <td style={{ textAlign: "right" }}>
                  {final && w.signer && <Act small onClick={async () => { const r = await settle(w, protocol, b); say(<>{r.byOthers ? "Already paid out." : "Paid out."} {r.received > 0n ? `You received ${ada(r.received)}. ` : ""}<TxLink hash={r.hash} /></>); }}>Pay out</Act>}
                  {!final && now > d.settleBy && w.signer && <Act small kind="ghost" onClick={async () => { const h = await refund(w, protocol, b); say(<>Refunded. <TxLink hash={h} /></>); }}>Refund</Act>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
