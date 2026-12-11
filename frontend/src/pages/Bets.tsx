import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { BetUtxo } from "@off/bet";
import { useWallet } from "../app/state";
import * as act from "../app/actions";
import { Gate } from "../components/Data";
import { Act, Chip, Empty, TxLink, useToast } from "../components/ui";
import { paymentsTo, type Payout } from "../chain/payout";
import type { Protocol } from "../chain/protocol";
import { ada, short } from "../lib/format";

/** What the bet script has paid to this wallet, whoever sent the payout (the keeper often does). */
function PaidOut({ protocol, me, refreshKey }: { protocol: Protocol; me: string; refreshKey: number }) {
  const [rows, setRows] = useState<Payout[] | null>(null);
  const market = protocol.market?.address;
  useEffect(() => {
    let live = true;
    if (market) paymentsTo(market, me).then((r) => live && setRows(r)).catch(() => live && setRows([]));
    return () => { live = false; };
  }, [market, me, refreshKey]);
  if (!rows || rows.length === 0) return null;
  return (
    <>
      <h2 style={{ marginTop: 40 }}>Paid out</h2>
      <div className="panel">
        <table>
          <tbody>
            {rows.map((r) => (
              <tr key={r.hash}><td>Paid out</td><td>{ada(r.received)} received</td><td className="muted small">{new Date(r.time).toLocaleString()}</td><td style={{ textAlign: "right" }}><TxLink hash={r.hash} /></td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export default function Bets() {
  const w = useWallet();
  const say = useToast();
  return (
    <>
      <h1>My bets</h1>
      {!w.signer ? (
        <Empty title="No wallet yet"><p className="muted">Make a test wallet and your bets show up here.</p><Link className="btn" to="/app/start">Make one in 60 seconds</Link></Empty>
      ) : (
        <Gate>
          {({ protocol, snapshot, now }) => {
            const me = w.signer!.address;
            const mine = snapshot.bets.filter((b) => b.datum.kind === "offer" ? b.datum.maker === me : b.datum.maker === me || b.datum.taker === me);
            const env = { p: protocol, signer: w.signer!, run: w.run };
            const done = (label: string) => (h: string) => say(<>{label} <TxLink hash={h} /></>);
            const paid = (s: act.Settled, verdict?: string) => say(<>{verdict === "void" ? "Refunded." : s.byOthers ? "Already paid out." : "Paid out."} {s.received > 0n ? `You received ${ada(s.received)}. ` : ""}<TxLink hash={s.hash} /></>);
            return (
              <>
                {mine.length === 0 ? (
                  <Empty title="You have no bets"><p className="muted">Pick a question on the board and back a side.</p><Link to="/app">Open the board</Link></Empty>
                ) : (
                  <div className="panel" style={{ overflowX: "auto" }}>
                    <table>
                      <thead><tr><th>Question</th><th>Your side</th><th>Stake</th><th>Status</th><th /></tr></thead>
                      <tbody>
                        {mine.map((b: BetUtxo) => {
                          const d = b.datum;
                          const q = snapshot.questions.find((x) => x.id === d.questionId);
                          const side = d.kind === "offer" ? d.side : d.maker === me ? d.makerSide : d.makerSide === "yes" ? "no" : "yes";
                          const final = q?.datum.state.kind === "final" ? q.datum.state : null;
                          const verdict = final?.answer;
                          const status = d.kind === "offer" ? <Chip>Waiting for someone to take it</Chip>
                            : !final ? <Chip kind="warn">Matched, question open</Chip>
                            : verdict === "void" ? <Chip kind="void">Void: refund due</Chip>
                            : verdict === side ? <Chip kind="live">You won</Chip> : <Chip kind="bad">You lost</Chip>;
                          return (
                            <tr key={b.utxo.input.txHash + b.utxo.input.outputIndex}>
                              <td><Link to={`/app/q/${d.questionId}`}>{q?.datum.question.text ?? short(d.questionId, 8)}</Link></td>
                              <td><Chip kind={side === "yes" ? "live" : "bad"}>{side.toUpperCase()}</Chip></td>
                              <td>{ada(d.stake)}</td>
                              <td>{status}</td>
                              <td style={{ textAlign: "right" }}>
                                {d.kind === "offer" && <Act small kind="ghost" onClick={async () => done("Offer cancelled.")(await act.cancelOffer(env, b))}>Cancel</Act>}
                                {d.kind === "matched" && final && <Act small onClick={async () => paid(await act.settleBet(env, b), verdict)}>{verdict === "void" ? "Refund" : verdict === side ? "Collect winnings" : "Settle"}</Act>}
                                {d.kind === "matched" && !final && now > d.settleBy && <Act small kind="ghost" onClick={async () => done("Refunded.")(await act.refundBet(env, b))}>Refund</Act>}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
                <PaidOut protocol={protocol} me={me} refreshKey={w.txLog.length + snapshot.bets.length} />
              </>
            );
          }}
        </Gate>
      )}
      {w.txLog.length > 0 && (
        <>
          <h2 style={{ marginTop: 40 }}>Your transactions</h2>
          <div className="panel">
            <table>
              <tbody>
                {w.txLog.map((t) => (
                  <tr key={t.hash}><td>{t.label}</td><td className="muted small">{new Date(t.at).toLocaleString()}</td><td style={{ textAlign: "right" }}><TxLink hash={t.hash} /></td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
