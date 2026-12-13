import { useEffect, useState } from "react";
import type { QuestionUtxo } from "@off/questions";
import type { Poll, Position } from "@off/dao";
import { findPositions, findVotes } from "@off/dao";
import type { Verdict } from "@off/data";
import type { BetUtxo } from "@off/bet";
import { MIN_STAKE, betFee } from "@off/bet";

import { useWallet } from "../app/state";
import * as act from "../app/actions";
import type { Protocol } from "../chain/protocol";
import type { Snapshot } from "../chain/snapshot";
import { offersOn } from "../chain/snapshot";
import { courtReady } from "../lib/positions";
import { actionsFor, challengeBy, phaseOf, TOO_LATE_TO_CHALLENGE, type ActionId } from "../lib/phase";
import { ada, adaInput, parseAda, short } from "../lib/format";
import { Act, Chip, TxLink, useToast } from "./ui";

/** Everything a person can do on one question, as the question's state allows. */
export function QuestionActions({ q, poll, snapshot, protocol, now }: {
  q: QuestionUtxo; poll: Poll | undefined; snapshot: Snapshot; protocol: Protocol; now: number;
}) {
  const w = useWallet();
  const say = useToast();
  const betCap = (q.datum.terms.bond * BigInt(q.datum.terms.maxBetPerBondBps)) / 10_000n;
  const [stake, setStake] = useState(() => adaInput(betCap < 5_000_000n ? betCap : 5_000_000n));
  const [evidence, setEvidence] = useState("");
  const [verdict, setVerdict] = useState<Verdict>("yes");
  const [positions, setPositions] = useState<Position[]>([]);
  const [voted, setVoted] = useState(false);
  const [need0, setNeed0] = useState<{ create: bigint; vote: bigint } | null>(null);
  const [uncounted, setUncounted] = useState(0);
  const [courtErr, setCourtErr] = useState<string | null>(null);
  const signer = w.signer;
  const env = signer ? { p: protocol, signer, run: w.run } : null;

  useEffect(() => {
    let live = true;
    (async () => {
      if (!signer) return setPositions([]);
      const p = await findPositions(protocol.ctx, signer.keyHash).catch(() => []);
      if (live) setPositions(p);
    })();
    return () => { live = false; };
  }, [signer, protocol, w.txLog.length]);
  useEffect(() => {
    let live = true;
    act.courtThresholds(protocol).then((t) => live && setNeed0({ create: t.create, vote: t.vote })).catch(() => undefined);
    return () => { live = false; };
  }, [protocol]);
  useEffect(() => {
    let live = true;
    (async () => {
      if (!signer || !poll) return setVoted(false);
      const v = await act.hasVoted(protocol, poll, signer.keyHash).catch(() => false);
      if (live) setVoted(v);
    })();
    return () => { live = false; };
  }, [signer, poll, protocol, w.txLog.length]);

  const { datum } = q;
  const phase = phaseOf(datum, poll, snapshot.chainTime);
  useEffect(() => {
    let live = true;
    if (!poll || !(phase === "court-endable" || phase === "court-tally")) { setUncounted(0); return; }
    findVotes(protocol.ctx, poll.id).then((v) => live && setUncounted(v.length)).catch(() => undefined);
    return () => { live = false; };
  }, [poll, phase, protocol, snapshot.chainTime, w.txLog.length]);
  const offers = offersOn(snapshot, q.id, now);
  const takeable = offers.filter((o) => o.datum.maker !== signer?.address);
  const state = datum.state;
  const list = actionsFor({
    phase,
    signer: signer !== null && (w.balances?.lovelace ?? 0n) > 0n || signer?.kind === "cip30",
    isRequester: signer?.address === datum.question.requester,
    isAnswerer: state.kind === "answered" && signer?.address === state.answerer,
    takeable: takeable.length,
    positions: positions.length,
    voted,
    uncounted,
    now: snapshot.chainTime,
    cancelBy: datum.question.cancelBy,
    answerBy: datum.question.answerBy,
    challengeBy: challengeBy(datum),
    wallNow: now,
  }, poll);
  const has = (id: ActionId) => list.find((a) => a.id === id);
  const why = (id: ActionId) => has(id)?.why;

  const cap = betCap;
  const stakeL = parseAda(stake);
  const stakeErr =
    stakeL === undefined ? "Enter an amount like 5 or 2.5."
    : stakeL < MIN_STAKE ? `The least is ${ada(MIN_STAKE)}.`
    : stakeL > cap ? `The most on this question is ${ada(cap)}.`
    : null;

  const closesAt = datum.question.eventTime - protocol.ctx.timing.takeLeadMs;
  const betFeeBps = protocol.deployment.bet?.feeBps ?? 0;
  const feeOnBet = stakeL === undefined ? 0n : betFee(2n * stakeL, betFeeBps);
  const need = signer === null;
  const ready = need0 ? courtReady(positions, need0, snapshot.chainTime) : { challenge: false, vote: false };
  // locking is offered while the wallet holds court tokens and has not yet got the positions to challenge and vote
  const holdsCourt = (w.balances?.court ?? 0n) > 0n;
  const lockStake = holdsCourt && (positions.length < 2 || !ready.challenge);
  const challengeBlock = !ready.challenge
    ? positions.length === 0
      ? "Lock your court stake first: challenging and voting each need a locked position."
      : "You need one more locked position: challenging uses one and voting needs another."
    : null;
  const toast = (label: string) => (hash: string) => say(<>{label} <TxLink hash={hash} /></>);

  const bet = (side: "yes" | "no") => async () => {
    if (!env) return;
    toast(`Offer placed for ${side.toUpperCase()}.`)(await act.placeBet(env, { questionId: q.id, side, stake: stakeL!, takerBy: closesAt }));
  };

  return (
    <div className="stack">
      {need && <div className="note">Make a test wallet to bet. <a href="/app/start">Start here</a>.</div>}

      {has("bet-yes") && (
        <div className="panel">
          <h3>Back a side</h3>
          <div className="field">
            <label htmlFor="stake">Your stake (ADA)</label>
            <input id="stake" inputMode="decimal" value={stake} onChange={(e) => setStake(e.target.value)} />
            {stakeErr ? <div className="err">{stakeErr}</div> : <div className="hint">The most on this question is {ada(cap)}, {datum.terms.maxBetPerBondBps / 100}% of its {ada(datum.terms.bond)} bond. Someone matches it. The winner takes both stakes{feeOnBet > 0n ? <>, less a {ada(feeOnBet)} fee</> : <>; there is no fee on a bet this small</>}. The offer closes at {new Date(closesAt).toUTCString()}, {protocol.ctx.timing.takeLeadMs / 60_000} minutes before the event.</div>}
          </div>
          <div className="row">
            <Act kind="yes" disabled={!has("bet-yes")!.enabled || stakeErr !== null} title={why("bet-yes")} onClick={bet("yes")}>Bet YES</Act>
            <Act kind="no" disabled={!has("bet-no")!.enabled || stakeErr !== null} title={why("bet-no")} onClick={bet("no")}>Bet NO</Act>
          </div>
          {why("bet-yes") && <p className="small muted" style={{ marginTop: 10 }}>{why("bet-yes")}</p>}
        </div>
      )}

      {phase === "waiting" && (
        <div className="panel">
          <h3>Open offers</h3>
          {offers.length === 0 ? <p className="muted small">None yet. Place the first one above.</p> : (
            <table>
              <thead><tr><th>Side</th><th>Stake</th><th /></tr></thead>
              <tbody>
                {offers.map((o) => {
                  const mine = o.datum.maker === signer?.address;
                  const other = o.datum.side === "yes" ? "NO" : "YES";
                  return (
                    <tr key={o.utxo.input.txHash + o.utxo.input.outputIndex}>
                      <td><Chip kind={o.datum.side === "yes" ? "live" : "bad"}>{o.datum.side.toUpperCase()}</Chip> <span className="small muted">{short(o.datum.maker, 6)}</span></td>
                      <td>{ada(o.datum.stake)}</td>
                      <td style={{ textAlign: "right" }}>
                        {mine ? (
                          <Act small kind="ghost" onClick={async () => env && toast("Offer cancelled.")(await act.cancelOffer(env, o as BetUtxo))}>Cancel</Act>
                        ) : (
                          <Act small disabled={!has("take")?.enabled} title={why("take")} onClick={async () => env && toast(`You took ${other}.`)(await act.takeBet(env, o as BetUtxo))}>Take {other}</Act>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {why("take") && offers.length > 0 && <p className="small muted" style={{ marginTop: 8 }}>{why("take")}</p>}
        </div>
      )}

      {has("answer") && (
        <div className="panel">
          <h3>Answer this question</h3>
          <p className="small muted">You lock a bond of {ada(datum.terms.bond)}. You get it back with the reward if nobody proves you wrong. If a court rules against you, the bond goes to the challenger.</p>
          <div className="row" role="radiogroup" aria-label="Your answer" style={{ marginBottom: 12 }}>
            {(["yes", "no", "void"] as Verdict[]).map((v) => (
              <button key={v} role="radio" aria-checked={verdict === v} className={`btn small ${verdict === v ? "dark" : "ghost"}`} onClick={() => setVerdict(v)}>{v.toUpperCase()}</button>
            ))}
          </div>
          <div className="field">
            <label htmlFor="ev">Evidence link</label>
            <input id="ev" value={evidence} onChange={(e) => setEvidence(e.target.value)} placeholder="https://..." />
          </div>
          <Act disabled={!has("answer")!.enabled || !/^https?:\/\//.test(evidence)} title={why("answer")} onClick={async () => env && toast(`Answered ${verdict.toUpperCase()}.`)(await act.answerQuestion(env, q.id, verdict, evidence))}>Answer and post the bond</Act>
        </div>
      )}

      {(has("challenge") || has("vote") || lockStake) && (
        <div className="panel">
          <h3>Court</h3>
          {lockStake && env && (
            <div className="field">
              {positions.length === 0 && <p className="small muted">You hold court stake but have not locked it. Challenging and voting each need a locked position.</p>}
              <Act kind="ghost" onError={setCourtErr} onClick={async () => { await act.lockCourtStake(env); say("Court stake locked."); }}>Lock court stake</Act>
            </div>
          )}
          {has("challenge") && (
            <div className="field">
              <p className="small muted">Challenging adds a bond of {ada(datum.terms.bond)} next to the answerer's. The court votes. The side that is right takes both bonds.</p>
              <Act kind="no" onError={setCourtErr} disabled={!has("challenge")!.enabled || !ready.challenge} title={why("challenge") ?? challengeBlock ?? undefined} onClick={async () => { if (env) { await act.challengeAnswer(env, q.id); say("Challenged. The court is open for votes."); } }}>Challenge this answer</Act>
              {has("challenge")!.enabled && challengeBlock && <p className="small muted" style={{ marginTop: 8 }}>{challengeBlock}</p>}
              {!has("challenge")!.enabled && why("challenge") === TOO_LATE_TO_CHALLENGE && <p className="small" role="status" style={{ marginTop: 8 }}>{TOO_LATE_TO_CHALLENGE}</p>}
            </div>
          )}
          {has("vote") && poll && (
            <div className="field">
              <p className="small muted">{voted ? "Your vote is in." : "Vote for what the named source shows. Your stake is locked until voting ends."}</p>
              <div className="row">
                {(["yes", "no", "void"] as Verdict[]).map((v) => (
                  <Act key={v} small kind={v === "yes" ? "yes" : v === "no" ? "no" : "ghost"} onError={setCourtErr} disabled={!has("vote")!.enabled || (!ready.vote && !holdsCourt)} title={why("vote")} onClick={async () => { if (env) { await act.castVote(env, poll, v); say(`Voted ${v.toUpperCase()}.`); } }}>Vote {v.toUpperCase()}</Act>
                ))}
              </div>
            </div>
          )}
          {courtErr && <p className="err small" role="alert" style={{ marginTop: 8 }}>{courtErr}</p>}
        </div>
      )}

      {has("next") && (
        <div className="panel">
          <h3>Next step</h3>
          {phase === "court-tally" && uncounted > 0 && poll && (
            <div className="note" role="alert" style={{ fontWeight: 700, marginBottom: 10 }}>
              Count the votes now ({Math.max(0, Math.ceil((act.pollTimes(poll).tallyEnd - now) / 1000))} s left). Votes that are not counted before the count window ends never count, and the court ends with no result.
            </div>
          )}
          {phase === "court-endable" && uncounted > 0 && <p className="small" style={{ marginBottom: 10 }}>{uncounted} {uncounted === 1 ? "vote is" : "votes are"} in. One click closes the vote and counts it.</p>}
          <p className="small muted">Anyone can run this step; it moves the question on and pays whoever is owed.</p>
          <Act kind="dark" onError={setCourtErr} disabled={!has("next")!.enabled} title={why("next")} onClick={async () => { if (env) toast("Done.")(await act.runNextStep(env, q, poll)); }}>{has("next")!.label}</Act>
          {courtErr && !(has("challenge") || has("vote") || lockStake) && <p className="err small" role="alert" style={{ marginTop: 8 }}>{courtErr}</p>}
        </div>
      )}

      {has("cancel-ask") && (
        <div className="panel">
          <h3>Your question</h3>
          <Act kind="ghost" disabled={!has("cancel-ask")!.enabled} title={why("cancel-ask")} onClick={async () => { if (env) toast("Question taken back.")(await act.cancelQuestion(env, q.id)); }}>{has("cancel-ask")!.label}</Act>
          {why("cancel-ask") && <p className="small muted" style={{ marginTop: 8 }}>{why("cancel-ask")}</p>}
        </div>
      )}
    </div>
  );
}

