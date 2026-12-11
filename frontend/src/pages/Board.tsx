import { useState } from "react";
import { Link } from "react-router-dom";
import { Gate } from "../components/Data";
import { QuestionCard } from "../components/QuestionCard";
import { liveQuestions, pollOf, settledQuestions } from "../chain/snapshot";
import { phaseOf } from "../lib/phase";
import { isTestRun } from "../lib/testRuns";
import { Empty } from "../components/ui";

const FILTERS = [
  ["all", "All open"],
  ["answer", "Needs an answer"],
  ["challenge", "Open to challenge"],
  ["court", "In court"],
  ["settled", "Settled"],
] as const;

export default function Board() {
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>("all");
  return (
    <>
      <div className="row spread">
        <div>
          <h1>Questions</h1>
          <p className="muted">Back a side with equal stakes. The answer is posted with a bond and anyone can challenge it. A bet can be as large as half the question's bond, and bets close when the event time comes.</p>
        </div>
        <Link className="btn dark" to="/app/ask">Ask a question</Link>
      </div>
      <Gate>
        {({ snapshot, now }) => {
          const live = liveQuestions(snapshot);
          const rows = (filter === "settled" ? settledQuestions(snapshot).filter((q) => !isTestRun(q.datum.question.text)) : live).filter((q) => {
            if (filter === "all" || filter === "settled") return true;
            const ph = phaseOf(q.datum, pollOf(snapshot, q), snapshot.chainTime);
            if (filter === "answer") return ph === "answerable" || ph === "waiting";
            if (filter === "challenge") return ph === "challengeable" || ph === "closable";
            return ph.startsWith("court");
          });
          return (
            <>
              <div className="filters" role="tablist">
                {FILTERS.map(([k, label]) => (
                  <button key={k} className={filter === k ? "on" : ""} onClick={() => setFilter(k)} role="tab" aria-selected={filter === k}>{label}</button>
                ))}
              </div>
              {rows.length === 0 ? (
                <Empty title={filter === "settled" ? "Nothing has settled yet" : "No questions here right now"}>
                  <p className="muted">Questions appear here as soon as someone asks one.</p>
                  <Link to="/app/ask">Ask the first one</Link>
                </Empty>
              ) : (
                <div className="grid">
                  {rows.map((q) => <QuestionCard key={q.id} q={q} snapshot={snapshot} now={now} />)}
                </div>
              )}
            </>
          );
        }}
      </Gate>
    </>
  );
}
