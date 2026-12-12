import { Link } from "react-router-dom";
import HoldersPanel from "../components/Holders";
import { DEFILLAMA_HACKS, repoDoc } from "../config";

export default function How() {
  return (
    <div className="narrow stack">
      <h1>How it works</h1>
      <p className="muted">Everything on this site runs on the Cardano preprod test network. Here is what happens behind each button, in plain words.</p>

      <div className="panel">
        <h2>A bet</h2>
        <p>One person offers a bet: a question, a side and a stake. Someone else takes the other side with the same stake. Both stakes sit in a contract. When the question is settled the winner is paid both stakes, less a small fee. If the question is void, both get their stake back. Nobody, including this site, can move the money any other way.</p>
      </div>

      <div className="panel">
        <h2>Where the answer comes from</h2>
        <p>Nobody holds the answer key. Someone answers the question and locks a bond of their own money behind the answer. For a short window anyone can challenge it by matching the bond.</p>
        <ul>
          <li><b>No challenge:</b> the answer stands. The answerer gets the bond back and the question's reward.</li>
          <li><b>Challenge:</b> a court opens. People who hold court stake vote on what the named source shows. The side that is right takes both bonds.</li>
          <li><b>No clear result:</b> the question is void, bets are refunded, and both bonds go to a sink so nobody gains from stalling.</li>
        </ul>
        <p>The court is the voting contract from the Cardano ContractsLibrary. This project adds the bonded answer and the bet around it. A market that already exists can read the same settled answers through a small adapter.</p>
      </div>

      <div className="panel">
        <h2>The question rule</h2>
        <p>A question must have one named source, one exact time in UTC, a fallback source, an explicit rule for when it is void, and no opinion words. The <Link to="/app/ask">ask page</Link> checks all five before you sign. Prices and chain facts are the live questions. Sports, posts and news appear only as templates: a post can be deleted or edited after the fact, which a vote cannot fix.</p>
      </div>

      <div className="panel">
        <h2>The test wallet</h2>
        <p>The wallet made in your browser is a recovery phrase kept in this browser's storage. Export it from the wallet button to keep it, or reset it to forget it. It holds test ADA only. If you prefer, connect a Cardano extension such as Lace or Eternl that is set to the preprod network.</p>
      </div>

      <HoldersPanel />

      <div className="panel">
        <h2>Why this exists</h2>
        <p>A betting market on Cardano lost money in August 2026, in an incident DefiLlama classes as oracle manipulation, with the cause not disclosed (<a href={DEFILLAMA_HACKS} target="_blank" rel="noreferrer">list of hacks</a>). We do not claim to know how it happened. We built the part that was missing from the picture: a result that anyone can challenge, with a cost to the person who posts a wrong one.</p>
      </div>

      <div className="panel">
        <h2>Read the details</h2>
        <ul>
          <li><a href={repoDoc("spec/README.md")} target="_blank" rel="noreferrer">Overview of the contracts</a></li>
          <li><a href={repoDoc("spec/answer.md")} target="_blank" rel="noreferrer">The bonded answer</a></li>
          <li><a href={repoDoc("spec/bet.md")} target="_blank" rel="noreferrer">The bet contract</a></li>
          <li><a href={repoDoc("spec/authority.md")} target="_blank" rel="noreferrer">The adapter for other markets</a></li>
          <li><a href={repoDoc("SECURITY.md")} target="_blank" rel="noreferrer">Attacks we tried, and the tests that pin each fix</a></li>
        </ul>
      </div>
    </div>
  );
}
