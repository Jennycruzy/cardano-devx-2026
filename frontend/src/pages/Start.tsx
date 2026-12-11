import { useState } from "react";
import { Link } from "react-router-dom";
import { useChain, useWallet } from "../app/state";
import { getTestFunds } from "../app/actions";
import { Act, TxLink } from "../components/ui";
import { ada } from "../lib/format";

type Step = "wallet" | "funds" | "bet";

export default function Start() {
  const { protocol, loaded } = useChain();
  const w = useWallet();
  const [fundTx, setFundTx] = useState<string | null>(null);
  const funded = (w.balances?.lovelace ?? 0n) > 0n;
  const step: Step = !w.signer ? "wallet" : !funded ? "funds" : "bet";
  const done = (s: Step) => ["wallet", "funds", "bet"].indexOf(s) < ["wallet", "funds", "bet"].indexOf(step);

  return (
    <div className="narrow stack">
      <h1>Your first bet in under a minute</h1>
      <p className="muted">No extension and no sign-up. This makes a test wallet in your browser and the faucet fills it with test ADA, which has no value.</p>
      {!loaded.ok && <div className="note err">Nothing is deployed to this site yet, so there is nothing to bet on. Come back once the contracts are live.</div>}
      <ol className="timeline">
        <li className={done("wallet") ? "done" : "now"}>
          <span className="dot" />
          <b>1. Make a test wallet</b>
          <p className="muted small">Kept in this browser. You can export or reset it from the wallet button at the top.</p>
          {step === "wallet" && <Act big disabled={!protocol} onClick={async () => { await w.startBurner(); }}>Make my wallet</Act>}
        </li>
        <li className={done("funds") ? "done" : step === "funds" ? "now" : ""}>
          <span className="dot" />
          <b>2. Get test ADA</b>
          <p className="muted small">The faucet sends a small fixed amount, once per wallet.</p>
          {step === "funds" && w.signer && protocol && (
            <Act big onClick={async () => {
              const r = await getTestFunds(protocol, w.signer!.address);
              w.note("Test ADA from the faucet", r.txHash);
              setFundTx(r.txHash);
              await w.refreshBalances();
            }}>Get test ADA</Act>
          )}
          {fundTx && <p className="small">Sent: <TxLink hash={fundTx} /></p>}
        </li>
        <li className={step === "bet" ? "now" : ""}>
          <span className="dot" />
          <b>3. Back a side</b>
          {funded ? (
            <>
              <p className="muted small">You have {ada(w.balances!.lovelace)}. Pick a question and bet YES or NO.</p>
              <Link className="btn big" to="/app">Choose a question</Link>
            </>
          ) : <p className="muted small">Pick a question on the board and bet YES or NO.</p>}
        </li>
      </ol>
    </div>
  );
}
