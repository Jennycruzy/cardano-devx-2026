import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { QuestionUtxo } from "@off/questions";
import { useChain, useWallet } from "../app/state";
import { getTestFunds } from "../app/actions";
import { findPositions } from "@off/dao";
import { pollOf, type Snapshot } from "../chain/snapshot";
import type { Protocol } from "../chain/protocol";
import { Gate } from "../components/Data";
import { QuestionActions } from "../components/QuestionActions";
import { Act, Chip, Empty, Ring, TxLink, useToast } from "../components/ui";
import { ada, short } from "../lib/format";
import { courtWinnings } from "../lib/reward";
import { findExactPayout, type Payout } from "../chain/payout";
import { questionUnit } from "@off/questions";
import { challengeBy, deadlineOf, phaseOf } from "../lib/phase";
import { minutesUntil, nextFakeAt, tooLateFor } from "../lib/replay";
import { isRealSource } from "../lib/testRuns";
import { healthLine, readKeeperHealth, type KeeperHealth } from "../chain/health";
import { BLOCKFROST_KEY, KOIOS_URL } from "../config";

export default function Replay() {
  return (
    <>
      <h1>Replay a faked result</h1>
      <p className="muted" style={{ maxWidth: "46em" }}>
        On the left, a live question where a labelled demo bot has posted a wrong answer on purpose. You challenge it, vote for what the source really shows, and watch the court reverse it and the bot's bond change hands. On the right, a simulation of what happens when one key decides.
      </p>
      <div className="split" style={{ marginTop: 24 }}>
        <Gate>{({ protocol, snapshot, now }) => <Live protocol={protocol} snapshot={snapshot} now={now} />}</Gate>
        <Simulation />
      </div>
    </>
  );
}

function Live({ protocol, snapshot, now }: { protocol: Protocol; snapshot: Snapshot; now: number }) {
  const me = useWallet().signer?.address;
  const bot = protocol.deployment.demo?.botAddress;
  const [picked, setPicked] = useState<string | null>(null);

  const fakes = bot
    ? snapshot.questions.filter((q) => {
        const s = q.datum.state;
        return (s.kind === "answered" || s.kind === "disputed") && /^Demo: faked result/.test(q.datum.question.text);
      })
    : [];
  // the newest wrong answer that can still be challenged comes first
  // a court this wallet opened stays first for as long as it runs, so the visitor never loses their own question
  const mine = (q: QuestionUtxo) => q.datum.state.kind === "disputed" && me !== undefined && q.datum.state.disputer === me;
  const rank = (q: QuestionUtxo) => (mine(q) ? 2 : phaseOf(q.datum, pollOf(snapshot, q), snapshot.chainTime) === "challengeable" ? 1 : 0);
  const at = (q: QuestionUtxo) => ("at" in q.datum.state ? q.datum.state.at : 0);
  fakes.sort((a, b) => rank(b) - rank(a) || at(b) - at(a));
  // past runs: settled by the court, about a real source, one per question text
  const seen = new Set<string>();
  const past = snapshot.questions
    .filter((q) => q.datum.state.kind === "final" && (q.datum.state as { how: string }).how === "court" && isRealSource(q.datum.question.text))
    .filter((q) => (seen.has(q.datum.question.text) ? false : (seen.add(q.datum.question.text), true)));

  if (!bot) {
    return (
      <div className="stack">
        <Empty title="No demo bot in this deployment"><p className="muted">The deployment record does not name the demo bot, so there is no wrong answer to challenge here.</p></Empty>
        <Past past={past} protocol={protocol} />
      </div>
    );
  }
  // a pick is honoured unless the visitor has a court of their own running
  const q: QuestionUtxo | undefined = (fakes[0] && mine(fakes[0]) ? fakes[0] : undefined) ?? fakes.find((f) => f.id === picked) ?? fakes[0];
  return (
    <div className="stack">
      <div className="panel">
        <div className="row spread"><h2 style={{ margin: 0 }}>Live question</h2><Chip kind="warn">Demo bot, labelled</Chip></div>
        {!q ? (
          <p className="muted" style={{ marginTop: 12 }}>The bot has no wrong answer waiting right now. {(() => { const at = nextFakeAt(snapshot.questions, now); return at !== undefined ? `The next one comes in about ${minutesUntil(at, now)} minute${minutesUntil(at, now) === 1 ? "" : "s"}` : "A new one is posted every few minutes, so check back soon"; })()}{past.length > 0 ? ", or open a past run below" : ""}.</p>
        ) : (
          <Run q={q} others={fakes} pick={setPicked} snapshot={snapshot} protocol={protocol} now={now} nextAt={nextFakeAt(snapshot.questions, now)} />
        )}
      </div>
      <KeeperLine protocol={protocol} now={now} />
      {q && <QuestionActions q={q} poll={pollOf(snapshot, q)} snapshot={snapshot} protocol={protocol} now={now} />}
      <Past past={past} protocol={protocol} />
    </div>
  );
}

/** When the keeper, which takes the closing steps, last put a transaction on chain. */
function KeeperLine({ protocol, now }: { protocol: Protocol; now: number }) {
  const address = protocol.deployment.keeper?.address;
  const [h, setH] = useState<KeeperHealth | null>(null);
  useEffect(() => {
    let live = true;
    if (!address || BLOCKFROST_KEY) return;
    const read = async () => {
      const tip = await protocol.provider.get("blocks/latest");
      const r = await readKeeperHealth(KOIOS_URL, address, Number(tip.height));
      if (live) setH(r);
    };
    read().catch(() => undefined);
    const id = setInterval(() => read().catch(() => undefined), 30_000);
    return () => { live = false; clearInterval(id); };
  }, [protocol, address]);
  if (!h) return null;
  const line = healthLine(h, now);
  return (
    <p className="small muted" style={{ margin: "0 4px" }}>
      <Chip kind={line.ok ? "live" : "warn"}>{line.ok ? "Keeper up" : "Keeper quiet"}</Chip> {line.text} {h.hash && <TxLink hash={h.hash} />}
    </p>
  );
}

function Run({ q, others, pick, snapshot, protocol, now, nextAt }: { q: QuestionUtxo; others: QuestionUtxo[]; pick: (id: string) => void; snapshot: Snapshot; protocol: Protocol; now: number; nextAt: number | undefined }) {
  const w = useWallet();
  const say = useToast();
  const { datum } = q;
  const s = datum.state;
  const poll = pollOf(snapshot, q);
  const phase = phaseOf(datum, poll, snapshot.chainTime);
  const dl = deadlineOf(datum, poll, phase, now);
  const funded = (w.balances?.lovelace ?? 0n) > 0n;
  const [locked, setLocked] = useState(false);
  useEffect(() => {
    let live = true;
    if (!w.signer) { setLocked(false); return; }
    findPositions(protocol.ctx, w.signer.keyHash).then((p) => live && setLocked(p.length > 0)).catch(() => undefined);
    return () => { live = false; };
  }, [w.signer, w.balances, protocol]);
  // stake counts whether it still sits in the wallet or is already locked for voting
  const staked = (w.balances?.court ?? 0n) > 0n || locked;
  const challenged = s.kind === "disputed";
  // too late for this wrong answer: say when the next one comes, before the visitor spends the time setting up
  const by = challengeBy(datum);
  const late = phase === "challengeable" && by !== undefined && tooLateFor(by, now, !!w.signer && funded && locked);
  const next = nextAt !== undefined
    ? `The next one comes in about ${minutesUntil(nextAt, now)} minute${minutesUntil(nextAt, now) === 1 ? "" : "s"}.`
    : "A new one comes every few minutes.";
  const lateNote = now >= (by ?? Infinity)
    ? `Too late to challenge this one: challenges stop 90 seconds before the window shuts. ${next}`
    : `Too little time left on this one to set up a wallet and challenge it. ${next} You can get the wallet ready now.`;
  const steps: { title: string; done: boolean; body: React.ReactNode }[] = [
    {
      title: "Get a wallet, test ADA and court stake",
      done: !!w.signer && funded && staked,
      body: !w.signer ? <Act onClick={async () => { await w.startBurner(); }}>Make a test wallet</Act>
        : !funded || !staked ? <Act onClick={async () => { const r = await getTestFunds(protocol, w.signer!.address); w.note("Test ADA and court stake", r.txHash); await w.refreshBalances(); say(<>Funded. <TxLink hash={r.txHash} /></>); }}>Get test ADA and court stake</Act>
        : <span className="small muted">Done. Locking the stake for voting is one click in the court panel below.</span>,
    },
    { title: "Look at the claim", done: challenged, body: <span className="small">The bot says <b>{"answer" in s ? s.answer.toUpperCase() : ""}</b>. Open the source and check the claim yourself: <SourceLink source={datum.question.source} />.</span> },
    { title: "Challenge it", done: challenged, body: late ? <span className="small"><b>{lateNote}</b></span> : <span className="small muted">Your bond matches the bot's {ada(datum.terms.bond)}.</span> },
    { title: "Vote for what the source shows", done: phase === "court-endable" || phase === "court-tally" || phase === "court-closable", body: <span className="small muted">Your locked court stake is your vote's weight.</span> },
    { title: "The court settles it", done: false, body: <span className="small muted">Anyone can run the closing steps. Whoever is right takes both bonds.</span> },
  ];
  const at = steps.findIndex((x) => !x.done);
  return (
    <>
      <p style={{ margin: "14px 0 6px", fontWeight: 700 }}>{datum.question.text}</p>
      <div className="row" style={{ marginBottom: 14 }}>
        <Link to={`/app/q/${q.id}`}>Open full page</Link>
        {"evidenceUrl" in s && s.evidenceUrl && <a href={s.evidenceUrl} target="_blank" rel="noreferrer">Bot's evidence</a>}
        {dl && <span className="row"><Ring remaining={dl.at - now} total={dl.total} /><span className="small muted">{dl.label}</span></span>}
      </div>
      {late && <div className="note" role="status" style={{ marginBottom: 12 }}>{lateNote}</div>}
      <ol className="timeline">
        {steps.map((st, i) => (
          <li key={st.title} className={st.done ? "done" : i === at ? "now" : ""}>
            <span className="dot" /><b>{st.title}</b>{i === at && st.body}
          </li>
        ))}
      </ol>
      {others.length > 1 && (
        <p className="small muted" style={{ marginTop: 14 }}>
          {others.length} wrong answers are waiting. {others.map((o) => <button key={o.id} className="btn ghost small" style={{ marginRight: 6 }} onClick={() => pick(o.id)}>{short(o.id, 4)}</button>)}
        </p>
      )}
    </>
  );
}

/** The question's source, with its first web address as a link. */
function SourceLink({ source }: { source: string }) {
  const url = /https?:\/\/\S+/.exec(source)?.[0];
  if (!url) return <i>{source}</i>;
  const [head, ...rest] = source.split(url);
  return <>{head}<a href={url} target="_blank" rel="noreferrer">{url}</a>{rest.join(url)}</>;
}

/** "You won X ADA", read from the transaction that closed the question: an output to this wallet of exactly what the court's winner is owed. */
function Won({ q, protocol }: { q: QuestionUtxo; protocol: Protocol }) {
  const w = useWallet();
  const [hit, setHit] = useState<Payout | null>(null);
  const me = w.signer?.address;
  const owed = courtWinnings(q.datum.terms.bond, q.datum.question.reward, q.datum.terms.feeBps);
  useEffect(() => {
    let live = true;
    if (!me) return;
    protocol.provider.assetTxs(questionUnit(protocol.ctx, q.id))
      .then((txs) => (txs.length ? findExactPayout(txs[txs.length - 1]!.hash, me, owed) : null))
      .then((p) => live && setHit(p))
      .catch(() => undefined);
    return () => { live = false; };
  }, [me, q.id, owed, protocol]);
  if (!hit) return null;
  return <> <b>You won {ada(hit.received)}</b> <TxLink hash={hit.hash} /></>;
}

function Past({ past, protocol }: { past: QuestionUtxo[]; protocol: Protocol }) {
  if (past.length === 0) return null;
  return (
    <div className="panel">
      <h3>Past runs the court settled</h3>
      <p className="small muted">Every step has its transaction link.</p>
      <ul style={{ paddingLeft: 18, margin: 0 }}>
        {past.map((p) => (
          <li key={p.id} style={{ marginBottom: 6 }}><Link to={`/app/q/${p.id}`}>{p.datum.question.text}</Link> <Chip kind={p.datum.state.kind === "final" && p.datum.state.answer === "yes" ? "live" : "bad"}>{p.datum.state.kind === "final" ? p.datum.state.answer.toUpperCase() : ""}</Chip><Won q={p} protocol={protocol} /></li>
        ))}
      </ul>
    </div>
  );
}

// ------------------------------------------------------------ simulation

/** A picture of the one-key path. It touches no chain and uses no numbers. */
function Simulation() {
  const [step, setStep] = useState(0);
  const labels = ["One key holds the answer", "The key publishes a faked result", "Money moves at once", "Nobody could challenge it"];
  return (
    <div className="sim" aria-label="Simulation of a one-key result">
      <span className="tag">SIMULATION</span>
      <h2 style={{ fontSize: "1.3rem" }}>The one-key path</h2>
      <p className="small muted">How a market behaves when one key publishes the result. Nothing here touches the chain.</p>
      <div className="flow" aria-live="polite">
        <span className={`node${step >= 0 ? " on" : ""}`}>Key</span><span className="arrow">→</span>
        <span className={`node${step >= 1 ? " on" : ""}`}>Result: YES (faked)</span><span className="arrow">→</span>
        <span className={`node${step >= 2 ? " on" : ""}`}>Pays the YES side</span>
      </div>
      <div className="bar bad" aria-hidden="true"><i style={{ width: `${Math.min(step, 2) * 50}%` }} /></div>
      <p style={{ margin: "14px 0", fontWeight: 700, minHeight: "1.5em" }}>{labels[Math.min(step, 3)]}</p>
      <div className="row">
        <button className="btn dark small" disabled={step >= 3} onClick={() => setStep((s) => s + 1)}>{step === 0 ? "Publish with the one key" : "Next"}</button>
        <button className="btn ghost small" disabled={step === 0} onClick={() => setStep(0)}>Reset</button>
      </div>
      <hr style={{ border: 0, borderTop: "1px dashed #cfa300", margin: "20px 0" }} />
      <p className="small muted" style={{ margin: 0 }}>
        With a challenge window and a court, the same fake would sit open for anyone to dispute, and the faker's bond would go to the challenger. That is what the live question on the left does, with real test transactions.
      </p>
    </div>
  );
}
