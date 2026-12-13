import { Link } from "react-router-dom";
import { useChain } from "../app/state";
import { DEFILLAMA_HACKS, REPO_URL } from "../config";
import { ada } from "../lib/format";
import { APP_NAME, Logo } from "../components/ui";

const PROOF = "A Cardano betting market lost money in August 2026 in an incident DefiLlama classes as oracle manipulation; the cause was not disclosed. Here a wrong result gets challenged, and the one who posted it loses their bond.";

function Counts() {
  const { loaded, snapshot, error, loading } = useChain();
  let cells: [string, string][] | null = null;
  if (snapshot) {
    const open = snapshot.questions.filter((q) => q.datum.state.kind !== "final").length;
    const matched = snapshot.bets.filter((b) => b.datum.kind === "matched");
    const locked = snapshot.bets.reduce((n, b) => n + (b.datum.kind === "matched" ? 2n * b.datum.stake : b.datum.stake), 0n);
    const court = snapshot.questions.filter((q) => q.datum.state.kind === "final" && (q.datum.state as { how: string }).how === "court").length;
    cells = [
      [String(open), "questions open"],
      [String(matched.length), "bets matched"],
      [ada(locked), "on the line now"],
      [String(court), "disputes settled by the court"],
    ];
  }
  return (
    <>
      <div className="counts" aria-live="polite">
        {(cells ?? [["–", "questions open"], ["–", "bets matched"], ["–", "on the line now"], ["–", "disputes settled by the court"]]).map(([n, l]) => (
          <div className="count" key={l}><b>{n}</b><span className="muted">{l}</span></div>
        ))}
      </div>
      <p className="small muted" style={{ marginTop: 12 }}>
        {cells ? "Read from the Cardano preprod chain just now." : !loaded.ok ? "These numbers are read from the chain once the contracts are deployed." : loading ? "Reading the chain…" : `The chain could not be read: ${error ?? "try again shortly"}.`}
      </p>
    </>
  );
}

const Pic = {
  back: (
    <svg className="pic" viewBox="0 0 220 92" aria-hidden="true">
      <rect x="6" y="14" width="98" height="62" rx="14" fill="#e9f5e4" /><text x="55" y="53" textAnchor="middle" fontWeight="800" fontSize="22" fill="#2f7d32">YES</text>
      <rect x="116" y="14" width="98" height="62" rx="14" fill="#fbebe9" /><text x="165" y="53" textAnchor="middle" fontWeight="800" fontSize="22" fill="#b3261e">NO</text>
    </svg>
  ),
  answer: (
    <svg className="pic" viewBox="0 0 220 92" aria-hidden="true">
      <rect x="10" y="12" width="200" height="68" rx="14" fill="#f5f6f3" stroke="#e4e6e2" />
      <rect x="24" y="26" width="86" height="12" rx="6" fill="#d8dbd5" /><rect x="24" y="48" width="130" height="10" rx="5" fill="#e4e6e2" />
      <rect x="150" y="22" width="48" height="26" rx="13" fill="#163300" /><text x="174" y="40" textAnchor="middle" fontWeight="800" fontSize="13" fill="#9fe870">bond</text>
    </svg>
  ),
  court: (
    <svg className="pic" viewBox="0 0 220 92" aria-hidden="true">
      <circle cx="46" cy="46" r="22" fill="#e6eefa" /><circle cx="110" cy="46" r="22" fill="#e6eefa" /><circle cx="174" cy="46" r="22" fill="#e6eefa" />
      <path d="M36 47l7 7 13-15" fill="none" stroke="#1d4f91" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M100 47l7 7 13-15" fill="none" stroke="#1d4f91" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M166 38l16 16M182 38l-16 16" stroke="#b3261e" strokeWidth="4" strokeLinecap="round" />
    </svg>
  ),
};

const SCAN = "https://preprod.cardanoscan.io/transaction/";
const RUN = [
  { at: "21:31", what: "Bot answers, wrong on purpose", tag: "YES", kind: "no", tx: "826c7f34b3d2f75d2f754ee033da94ceca804f89c8d70384e6f8587cf2ed5550" },
  { at: "21:43", what: "Challenged with a 100 ADA bond", tag: "NO", kind: "yes", tx: "484987e98aec2aaaae7679cd08659eec36189b578484f09cc28bb1737387ba42" },
  { at: "21:58", what: "Court votes, counted in one block", tag: "NO", kind: "yes", tx: "e38c6f16a881c7901ab8de72339da542bad4e97a601bdcf13f887ac593b78bb3" },
  { at: "22:02", what: "Settled on chain", tag: "PAID", kind: "yes", tx: "62005974c4e34ad0247f24d151e378c88174d1cb63a75f00d6eb1468daa5e0f3" },
];

function CourtCard() {
  return (
    <aside className="courtcard" aria-label="A recorded court run">
      <span className="chip">Recorded court run · 12 Dec 2026</span>
      <p className="cc-q">Was Cardano preprod block 5521920 made at or before 21:30 UTC?</p>
      <ol className="cc-steps">
        {RUN.map((r, i) => (
          <li key={r.at} style={{ animationDelay: `${0.5 + i * 0.35}s` }}>
            <span className="cc-at">{r.at}</span>
            <a href={SCAN + r.tx} target="_blank" rel="noreferrer">{r.what}</a>
            <span className={`cc-tag ${r.kind}`}>{r.tag}</span>
          </li>
        ))}
      </ol>
      <div className="cc-paid"><span>Paid to the challenger</span><b>258.8 ADA</b></div>
      <p className="small muted" style={{ margin: 0 }}>Cardano preprod test network. Times in UTC. Each step links to its transaction.</p>
    </aside>
  );
}

export default function Landing() {
  return (
    <>
      <header className="top">
        <div className="wrap">
          <Link to="/" className="brand"><Logo />{APP_NAME}</Link>
          <nav className="nav" aria-label="Main">
            <Link to="/app">Board</Link>
            <Link to="/app/replay">Replay a faked result</Link>
            <Link to="/app/how">How it works</Link>
          </nav>
          <Link className="btn small dark" to="/app">Open the app</Link>
        </div>
      </header>

      <main>
        <section className="hero wrap">
          <div className="hero-grid">
          <div className="hero-copy">
          <h1>Bet on a fact. Nobody holds the answer key.</h1>
          <p className="lead">
            Back YES or NO on a plain question with anyone. The answer is posted with money behind it,
            anyone can challenge it, and a court settles the fight. No account, no wallet extension.
          </p>
          <div className="row" style={{ marginBottom: 32 }}>
            <Link className="btn big" to="/app/start">Try it in 60 seconds</Link>
            <Link className="btn big ghost" to="/app">Look at the board</Link>
          </div>
          <p className="proof">
            {PROOF} <a href={DEFILLAMA_HACKS} target="_blank" rel="noreferrer">DefiLlama hacks list</a>
          </p>
          </div>
          <CourtCard />
          </div>
        </section>

        <section className="section wash">
          <div className="wrap">
            <h2>Three steps</h2>
            <div className="steps">
              <div className="step">{Pic.back}<div className="num">1</div><h3>Back a side</h3><p className="muted">Pick a question, say YES or NO, and put in a stake. Someone takes the other side with the same amount.</p></div>
              <div className="step">{Pic.answer}<div className="num">2</div><h3>An answer arrives with a bond</h3><p className="muted">Whoever answers locks a bond of their own money. A wrong answer costs them that bond.</p></div>
              <div className="step">{Pic.court}<div className="num">3</div><h3>Anyone can challenge</h3><p className="muted">For a short window anyone can dispute it. A court of stakers votes, the faker's bond goes to the challenger, and the bet pays the right side.</p></div>
            </div>
          </div>
        </section>

        <section className="section wrap">
          <h2>Right now, on chain</h2>
          <Counts />
        </section>

        <section className="section wash">
          <div className="wrap row spread">
            <div style={{ maxWidth: 560 }}>
              <h2>See a faked result fail</h2>
              <p className="muted">A labelled demo bot posts a wrong answer on a live question. You challenge it, vote, and watch the court flip it and the bond change hands. Next to it, a simulation shows what happens when one key decides.</p>
            </div>
            <Link className="btn dark big" to="/app/replay">Replay a faked result</Link>
          </div>
        </section>
      </main>

      <footer className="foot">
        <div className="wrap row spread">
          <span>Runs on the Cardano preprod test network. Test ADA has no value.</span>
          <span className="row"><Link to="/app/how">How it works</Link><a href={REPO_URL} target="_blank" rel="noreferrer">Source on GitHub</a></span>
        </div>
      </footer>
    </>
  );
}
