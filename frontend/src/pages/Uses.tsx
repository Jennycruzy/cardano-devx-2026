import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Gate } from "../components/Data";
import { Chip, Empty, TxLink } from "../components/ui";
import type { Protocol } from "../chain/protocol";
import type { Snapshot } from "../chain/snapshot";
import { addressUrl, NETWORK, repoDoc } from "../config";
import { short } from "../lib/format";
import { loadUses, rowsFor, type Row, type UsedQuestion, type Uses } from "../lib/uses";

/** Is the output of a transaction that locked funds still at the contract? */
function useLocked(protocol: Protocol, address: string, hashes: string[]): Record<string, boolean | undefined> {
  const [held, setHeld] = useState<Record<string, boolean | undefined>>({});
  const key = hashes.join(",");
  useEffect(() => {
    let live = true;
    protocol.provider
      .fetchAddressUTxOs(address)
      .then((utxos) => {
        if (live) setHeld(Object.fromEntries(hashes.map((h) => [h, utxos.some((u) => u.input.txHash === h)])));
      })
      .catch(() => undefined);
    return () => { live = false; };
  }, [protocol, address, key]);
  return held;
}

function Steps({ rows, held }: { rows: Row[]; held: Record<string, boolean | undefined> }) {
  return (
    <table>
      <tbody>
        {rows.map((r) => (
          <tr key={r.step}>
            <td>{r.label}</td>
            <td>
              {r.step.startsWith("lock-") && held[r.hash] !== undefined && (
                held[r.hash] ? <Chip kind="warn">Still locked</Chip> : <Chip kind="live">Paid out</Chip>
              )}
            </td>
            <td style={{ textAlign: "right" }}><TxLink hash={r.hash} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Contract({ title, address, intro, uses, kind, protocol, question }: { question: React.ReactNode; title: string; address: string; intro: React.ReactNode; uses: Uses; kind: "vesting" | "protection"; protocol: Protocol }) {
  const rows = rowsFor(uses, kind);
  const held = useLocked(protocol, address, rows.filter((r) => r.step.startsWith("lock-")).map((r) => r.hash));
  return (
    <>
    {question}
    <div className="panel">
      <div className="row spread"><h2 style={{ margin: 0 }}>{title}</h2></div>
      <p style={{ marginTop: 10 }}>{intro}</p>
      <p className="small muted">Contract address <a className="mono" href={addressUrl(address)} target="_blank" rel="noreferrer">{short(address, 12)}</a></p>
      <Steps rows={rows} held={held} />
    </div>
    </>
  );
}

function QuestionPanel({ title, uq, snapshot }: { title: string; uq: UsedQuestion; snapshot: Snapshot }) {
  const q = snapshot.questions.find((x) => x.id === uq.id);
  const state = q?.datum.state;
  const settled = state?.kind === "final" ? state.answer : undefined;
  return (
    <div className="panel">
      <h2 style={{ marginTop: 0 }}>{title}</h2>
      <p style={{ fontWeight: 700 }}><Link to={`/app/q/${uq.id}`}>{q?.datum.question.text ?? uq.text}</Link></p>
      <p className="row small">
        {settled ? <Chip kind={settled === "void" ? "void" : "live"}>Settled: {settled.toUpperCase()}</Chip> : <Chip kind="warn">{state ? state.kind : "Settled earlier"}</Chip>}
        <span className="muted">Asked in</span> <TxLink hash={uq.askTx} />
        {uq.answerTx && <><span className="muted">answered in</span> <TxLink hash={uq.answerTx} /></>}
        {uq.finaliseTx && <><span className="muted">settled in</span> <TxLink hash={uq.finaliseTx} /></>}
      </p>
    </div>
  );
}

function Body({ uses, snapshot, protocol }: { uses: Uses; snapshot: Snapshot; protocol: Protocol }) {
  return (
    <div className="stack">
      <Contract
        protocol={protocol}
        uses={uses}
        kind="vesting"
        question={<QuestionPanel title="The question the vesting contract read" uq={uses.questions.vesting} snapshot={snapshot} />}
        title="The library's vesting contract, unchanged"
        address={uses.vestingAddress}
        intro={<>The ContractsLibrary vesting contract lets its beneficiary be a script. Here the beneficiary is the answer adapter for one result of this question, so the funds leave only in a transaction that shows the question settled with that result. A vault waiting for the other result stays shut.</>}
      />
      <Contract
        protocol={protocol}
        uses={uses}
        kind="protection"
        question={<QuestionPanel title="The question the price protection read" uq={uses.questions.protection} snapshot={snapshot} />}
        title="Price protection"
        address={uses.protection.address}
        intro={<>Funds locked against a question. If it settles the way the vault names, the protected party is paid; on any other result, or if the question is void, the funder gets the funds back. After a deadline, a question that never settled refunds the funder.</>}
      />

      {uses.rejected.length > 0 && (
        <div className="panel">
          <h2 style={{ marginTop: 0 }}>Refused by the chain's rules</h2>
          <p className="small muted">Each of these was tried on the test network, and the contract's check turned it down before it could be sent.</p>
          <table>
            <tbody>
              {uses.rejected.map((r) => (
                <tr key={r.what}><td>{r.what}</td><td className="muted small">{r.reason.slice(0, 140)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="small muted">How they read the answer: <a href={repoDoc("spec/authority.md")} target="_blank" rel="noreferrer">the adapter and <code>read_final</code></a>.</p>
    </div>
  );
}

export default function Uses() {
  const uses = loadUses(NETWORK);
  return (
    <>
      <h1>Other contracts that use the answers</h1>
      <p className="muted" style={{ maxWidth: "46em" }}>
        A settled answer is a record anyone can read. These contracts did, on the test network, with no change to the answer script.
      </p>
      {!uses ? (
        <Empty title="Nothing to show yet"><p className="muted">No run of these contracts is recorded for this network.</p></Empty>
      ) : (
        <Gate>{({ protocol, snapshot }) => <Body uses={uses} snapshot={snapshot} protocol={protocol} />}</Gate>
      )}
    </>
  );
}
