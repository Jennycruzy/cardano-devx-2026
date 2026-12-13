import { Link } from "react-router-dom";
import type { QuestionUtxo } from "@off/questions";
import type { Snapshot } from "../chain/snapshot";
import { betsOn, offersOn, pollOf } from "../chain/snapshot";
import { ada, utc } from "../lib/format";
import { deadlineOf, PHASE_LABEL, phaseOf, type Phase } from "../lib/phase";
import { Chip, Ring } from "./ui";

export const chipKind = (phase: Phase) =>
  phase === "final" ? "void"
  : phase === "lapsed" ? "bad"
  : phase.startsWith("court") ? "court"
  : phase === "challengeable" ? "warn"
  : phase === "answerable" || phase === "closable" ? "live"
  : undefined;

/** Remaining time uses the wall clock; the chain time can lag a minute behind it. */
export function QuestionCard({ q, snapshot, now }: { q: QuestionUtxo; snapshot: Snapshot; now: number }) {
  const lead = 600_000; // the app's offer lead (the SDK's public timing)
  const poll = pollOf(snapshot, q);
  const phase = phaseOf(q.datum, poll, snapshot.chainTime);
  const dl = deadlineOf(q.datum, poll, phase, now);
  const offers = offersOn(snapshot, q.id, now);
  const side = (s: "yes" | "no") => {
    const mine = offers.filter((o) => o.datum.side === s);
    const best = mine.reduce<bigint>((m, o) => (o.datum.stake > m ? o.datum.stake : m), 0n);
    return { n: mine.length, best };
  };
  const yes = side("yes");
  const no = side("no");
  const matched = betsOn(snapshot, q.id).filter((b) => b.datum.kind === "matched").length;
  const s = q.datum.state;
  // offers close ten minutes before the event, and only an open question takes bets
  const closed = s.kind !== "open" || now >= q.datum.question.eventTime - lead;
  const none = closed ? "betting closed" : "no offers";
  return (
    <Link to={`/app/q/${q.id}`} className="card">
      <div className="head">
        <div className="q">{q.datum.question.text}</div>
        {dl ? <Ring remaining={dl.at - now} total={dl.total} /> : null}
      </div>
      <div className="row">
        <Chip kind={chipKind(phase)}>{PHASE_LABEL[phase]}</Chip>
        {s.kind === "final" && <Chip kind={s.answer === "void" ? "void" : s.answer === "yes" ? "live" : "bad"}>Result: {s.answer.toUpperCase()}</Chip>}
        {dl && <span className="small muted">{dl.label}</span>}
      </div>
      <div className="sides">
        <div className="side yes">YES <small>{yes.n > 0 ? `${yes.n} open, up to ${ada(yes.best)}` : none}</small></div>
        <div className="side no">NO <small>{no.n > 0 ? `${no.n} open, up to ${ada(no.best)}` : none}</small></div>
      </div>
      <div className="meta">
        <span>Bond {ada(q.datum.terms.bond)}</span>
        <span>Largest bet {ada((q.datum.terms.bond * BigInt(q.datum.terms.maxBetPerBondBps)) / 10_000n)}</span>
        <span>Reward {ada(q.datum.question.reward)}</span>
        {matched > 0 && <span>{matched} matched</span>}
        <span>{utc(q.datum.question.eventTime)}</span>
      </div>
    </Link>
  );
}
