import { useState } from "react";
import { Link, NavLink, Outlet } from "react-router-dom";
import { useChain, useWallet } from "../app/state";
import { getTestFunds } from "../app/actions";
import { ada, short } from "../lib/format";
import { addressUrl, REPO_URL } from "../config";
import { Act, APP_NAME, Logo, ToastProvider, TxLink, useToast } from "./ui";

export function WalletPill() {
  const w = useWallet();
  const { protocol } = useChain();
  const say = useToast();
  const [open, setOpen] = useState(false);
  const [phrase, setPhrase] = useState("");

  if (!w.signer) {
    return (
      <div className="pill">
        <Act small onClick={async () => { await w.startBurner(); }} disabled={!protocol}>
          Make a test wallet
        </Act>
      </div>
    );
  }
  const download = () => {
    const text = w.exportBurner();
    if (!text) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
    a.download = "test-wallet-phrase.txt";
    a.click();
  };
  return (
    <div className="pill">
      <button onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <i className="dotlive" />
        {w.balances ? ada(w.balances.lovelace) : "…"}
      </button>
      {open && (
        <div className="pop stack">
          <div>
            <div className="muted small">{w.signer.label}{w.signer.kind === "burner" ? " (kept in this browser)" : ""}</div>
            <div className="bal">{w.balances ? ada(w.balances.lovelace) : "…"}</div>
            <div className="small muted">Court stake: {w.balances ? w.balances.court.toString() : "…"}</div>
          </div>
          <a className="mono small" href={addressUrl(w.signer.address)} target="_blank" rel="noreferrer">{short(w.signer.address, 12)}</a>
          {w.signer.kind === "burner" && protocol && (
            <Act small onClick={async () => {
              const r = await getTestFunds(protocol, w.signer!.address);
              w.note("Test ADA from the faucet", r.txHash);
              await w.refreshBalances();
              say(<>Test ADA sent. <TxLink hash={r.txHash} /></>);
            }}>Get test ADA</Act>
          )}
          {w.signer.kind === "burner" && (
            <>
              <div className="row">
                <button className="btn ghost small" onClick={download}>Export phrase</button>
                <button className="btn ghost small" onClick={() => { if (confirm("Forget this test wallet? Without its phrase, its funds are gone.")) void w.resetBurner(); }}>Reset</button>
              </div>
              <div>
                <label htmlFor="imp">Use a phrase you already have</label>
                <div className="row">
                  <input id="imp" value={phrase} onChange={(e) => setPhrase(e.target.value)} placeholder="12, 15 or 24 words" style={{ flex: 1 }} />
                  <Act small kind="ghost" disabled={phrase.trim() === ""} onClick={async () => { await w.importBurner(phrase); setPhrase(""); }}>Use</Act>
                </div>
              </div>
            </>
          )}
          {w.signer.kind === "cip30" && <button className="btn ghost small" onClick={w.disconnect}>Disconnect</button>}
          {w.signer.kind === "burner" && w.installed.length > 0 && (
            <div>
              <div className="small muted">Or use a wallet extension</div>
              <div className="row">
                {w.installed.map((n) => (
                  <Act key={n} small kind="ghost" onClick={() => w.connect(n)}>{n}</Act>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function AppLayout() {
  const w = useWallet();
  return (
    <ToastProvider>
      <header className="top">
        <div className="wrap">
          <Link to="/" className="brand"><Logo />{APP_NAME}</Link>
          <nav className="nav" aria-label="Main">
            <NavLink to="/app" end className={({ isActive }) => (isActive ? "on" : "")}>Board</NavLink>
            <NavLink to="/app/bets" className={({ isActive }) => (isActive ? "on" : "")}>My bets</NavLink>
            <NavLink to="/app/ask" className={({ isActive }) => (isActive ? "on" : "")}>Ask</NavLink>
            <NavLink to="/app/replay" className={({ isActive }) => (isActive ? "on" : "")}>Replay a faked result</NavLink>
            <NavLink to="/app/uses" className={({ isActive }) => (isActive ? "on" : "")}>Other contracts</NavLink>
            <NavLink to="/app/how" className={({ isActive }) => (isActive ? "on" : "")}>How it works</NavLink>
          </nav>
          <WalletPill />
        </div>
      </header>
      <main className="wrap page">
        <Outlet />
      </main>
      {w.busy && <BusyBar label={w.busy} />}
      <footer className="foot">
        <div className="wrap row spread">
          <span>Test network only. Test ADA has no value.</span>
          <a href={REPO_URL} target="_blank" rel="noreferrer">Source on GitHub</a>
        </div>
      </footer>
    </ToastProvider>
  );
}

function BusyBar({ label }: { label: string }) {
  return (
    <div className="toasts"><div className="toast row"><i className="spin" style={{ width: 14, height: 14, border: "2px solid #9fe870", borderRightColor: "transparent", borderRadius: "50%", animation: "spin .8s linear infinite" }} />{label}: waiting for your signature and the chain…</div></div>
  );
}
