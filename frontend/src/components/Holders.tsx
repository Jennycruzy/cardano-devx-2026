import { useEffect, useState } from "react";

import { listPositions } from "@off/dao";

import { useChain } from "../app/state";
import { addressUrl, KOIOS_URL, KOIOS_TOKEN, NETWORK, repoDoc, tokenUrl } from "../config";
import { holderShares, type Holders as Shares, type HolderRow } from "../lib/holders";
import { short } from "../lib/format";
import { stakeWeights, type Weights } from "../lib/weight";

// The record of the court tokens sent to the script with no spending path, if there is one.
const lockFiles = import.meta.glob("../../../deployments/*-court-lock.json", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
function lockedAddress(): string | undefined {
  const text = Object.entries(lockFiles).find(([k]) => k.endsWith(`/${NETWORK}-court-lock.json`))?.[1];
  try {
    return text ? (JSON.parse(text).lockedForever?.address as string | undefined) : undefined;
  } catch {
    return undefined;
  }
}

// The operator's jurors: staked on purpose, so that a few faucet wallets can not decide a court. Each has its own key and
// reads the price from its own source.
const jurorFiles = import.meta.glob("../../../deployments/*-court-juror.json", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
type JurorInfo = { keyHash: string; reads: string; address?: string };
function jurorsOf(): { jurors: JurorInfo[]; perDay: number } | undefined {
  const text = Object.entries(jurorFiles).find(([k]) => k.endsWith(`/${NETWORK}-court-juror.json`))?.[1];
  try {
    const j = text ? JSON.parse(text) : undefined;
    if (!j) return undefined;
    const jurors: JurorInfo[] = Array.isArray(j.jurors)
      ? j.jurors.map((x: JurorInfo) => ({ keyHash: x.keyHash, reads: x.reads, address: x.address }))
      : [{ keyHash: j.ownerKeyHash as string, reads: "the named source" }];
    return { jurors, perDay: Number(j.faucetCourtPerDay) };
  } catch {
    return undefined;
  }
}

/** Who holds the test court token, read live from the chain index. */
export default function HoldersPanel() {
  const { loaded, protocol } = useChain();
  const [weights, setWeights] = useState<Weights | null>(null);
  const [weightFailed, setWeightFailed] = useState(false);
  const [shares, setShares] = useState<Shares | null>(null);
  const [failed, setFailed] = useState(false);
  const dep = loaded.ok ? loaded.deployment : null;
  const token = dep?.record.params.courtToken;
  const locked = lockedAddress();
  const juror = jurorsOf();
  const jurorOf = (owner: string) => juror?.jurors.find((j) => j.keyHash === owner);
  // the court stake script holds every voter's locked tokens; the voting weight above splits it by owner
  const stakeAt = dep?.record.scripts?.stake?.address;
  const policy = token?.policyId;
  const name = token?.name;

  useEffect(() => {
    if (!policy || !name) return;
    let live = true;
    const headers: Record<string, string> = { accept: "application/json" };
    if (KOIOS_TOKEN) headers.authorization = `Bearer ${KOIOS_TOKEN}`;
    fetch(`${KOIOS_URL}/asset_addresses?_asset_policy=${policy}&_asset_name=${name}`, { headers })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((rows: HolderRow[]) => live && setShares(holderShares(rows, 8, locked ? [locked] : [], stakeAt ? [stakeAt] : [])))
      .catch(() => live && setFailed(true));
    return () => { live = false; };
  }, [policy, name, locked, stakeAt]);

  const ctx = protocol?.ctx;
  useEffect(() => {
    if (!ctx) return;
    let live = true;
    listPositions(ctx)
      .then((ps) => live && setWeights(stakeWeights(ps.map((p) => ({ owner: p.datum.owner.kind === "key" ? p.datum.owner.hash : "script " + p.datum.owner.hash, stake: p.stake })))))
      .catch(() => live && setWeightFailed(true));
    return () => { live = false; };
  }, [ctx]);

  if (!dep || !token) return null;
  const deployerKey = dep.record.params.settingsAuthKeyHash;
  const labels = new Map<string, string>();
  const stake = dep.record.scripts?.stake?.address;
  if (stake) labels.set(stake, "Court stake script (locked by voters)");
  if (locked) labels.set(locked, "Locked forever (no spending path)");
  if (dep.bet) labels.set(dep.bet.feeAddress, "Faucet and bet fee address");

  return (
    <div className="panel">
      <h2>Who holds the court</h2>
      <p>Only court token staked in a court stake position votes; tokens sitting in a wallet do not. The first figure is the voting weight, read from the stake positions on chain just now. The table after it lists who holds the token at all.</p>
      <h3>Voting weight</h3>
      {weightFailed && <p className="muted">The stake positions could not be read. Try again in a moment.</p>}
      {!weights && !weightFailed && <p className="muted">Reading the stake positions...</p>}
      {weights && (
        <>
          <p>
            <b>{weights.total.toLocaleString("en-US")} staked</b> by {weights.owners.length} owners. The largest owner has <b>{weights.largest.toFixed(2)}%</b> of the staked total.
          </p>
          {juror && (
            <p className="small">
              The operator stakes on purpose, and says so here: {juror.jurors.length === 1 ? "its juror votes" : `${juror.jurors.length} jurors, each with its own key, vote`} in every court with all of their stake, for what the named source shows{juror.jurors.length > 1 ? ", each reading it on its own" : ""}. The faucet gives out at most {juror.perDay.toLocaleString("en-US")} court stake a day, so a crowd of new wallets can not outvote them within a day. This is a test court run by one operator; on a real deployment the token and the jurors would belong to the community.
            </p>
          )}
          <table>
            <thead>
              <tr><th>#</th><th>Position owner</th><th>Staked</th><th>Share of voting weight</th></tr>
            </thead>
            <tbody>
              {weights.owners.map((o, i) => (
                <tr key={o.owner}>
                  <td>{i + 1}</td>
                  <td>
                    {jurorOf(o.owner)?.address ? <a href={addressUrl(jurorOf(o.owner)!.address!)} target="_blank" rel="noreferrer">{short(o.owner, 8)}</a> : short(o.owner, 8)}
                    <div className="small muted">{o.owner === deployerKey ? "Deployer key. " : ""}{jurorOf(o.owner) ? `Operator juror, votes in every court. Reads ${jurorOf(o.owner)!.reads}. ` : ""}{o.positions} position{o.positions === 1 ? "" : "s"}</div>
                  </td>
                  <td>{o.stake.toLocaleString("en-US")}</td>
                  <td>{o.percent.toFixed(2)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <h3 style={{ marginTop: 22 }}>Token holders</h3>
      {failed && <p className="muted">The chain index could not be reached. Try again in a moment.</p>}
      {!shares && !failed && <p className="muted">Reading the chain...</p>}
      {shares && (
        <>
          <p>
            <b>Total supply held: {shares.total.toLocaleString("en-US")}</b> across {shares.count} addresses. The largest holder has <b>{shares.largest.toFixed(2)}%</b>{locked && shares.locked > 0n ? <>, but that is the locked address below.</> : "."}
          </p>
          {locked && shares.locked > 0n && shares.largestVoting && (
            <p>
              Set aside the {shares.locked.toLocaleString("en-US")} tokens locked forever{shares.pooled > 0n ? <>, and the {shares.pooled.toLocaleString("en-US")} in the court stake script, which belong to the voters who locked them (split by owner under Voting weight above)</> : null}. The <b>largest single wallet</b> then holds {shares.largestVoting.quantity.toLocaleString("en-US")}: <b>{shares.largestVotingOfSupply.toFixed(2)}%</b> of the supply, or <b>{shares.largestVotingOfVoting.toFixed(2)}%</b> of the {(shares.total - shares.locked).toLocaleString("en-US")} that can still move.
            </p>
          )}
          <table>
            <thead>
              <tr><th>#</th><th>Holder</th><th>Tokens</th><th>Share</th></tr>
            </thead>
            <tbody>
              {shares.top.map((h, i) => (
                <tr key={h.address}>
                  <td>{i + 1}</td>
                  <td>
                    <a href={addressUrl(h.address)} target="_blank" rel="noreferrer">{short(h.address, 10)}</a>
                    {labels.has(h.address) && (
                      <div className="small muted">
                        {labels.get(h.address)}
                        {h.address === locked && <> (<a href={repoDoc("on-chain/validators/locked_forever.ak")} target="_blank" rel="noreferrer">its script</a>)</>}
                      </div>
                    )}
                  </td>
                  <td>{h.quantity.toLocaleString("en-US")}</td>
                  <td>{h.percent.toFixed(2)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="small muted" style={{ marginTop: 12 }}>
            The token's rules let it be made once and never burned, so the supply cannot shrink; the deployer instead sent most of its share to an address that no one can spend from. The faucet holds a stock and hands each new wallet 300. A real deployment would use a token its own community already holds. <a href={tokenUrl(token.policyId + token.name)} target="_blank" rel="noreferrer">See the token on Cardanoscan</a>.
          </p>
        </>
      )}
    </div>
  );
}
