import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { useChain } from "../app/state";
import type { Snapshot } from "../chain/snapshot";
import type { Protocol } from "../chain/protocol";
import { DEPLOYMENT_FILE } from "../config";
import { Empty } from "./ui";

/** Shows what is wrong when the chain can not be read, or hands the data to its children. */
export function Gate({ children }: { children: (d: { protocol: Protocol; snapshot: Snapshot; now: number }) => ReactNode }) {
  const { loaded, protocol, snapshot, error, loading, now } = useChain();
  if (!loaded.ok) {
    return (
      <Empty title={loaded.reason === "missing" ? "Nothing is deployed to read yet" : "The deployment file could not be read"}>
        <p className="muted">
          {loaded.reason === "missing" ? (
            <>This app reads its questions from the chain through the deployment record <code>{DEPLOYMENT_FILE}</code>, which is not in this build. It appears when the contracts are deployed to the test network.</>
          ) : (
            <>{loaded.detail}</>
          )}
        </p>
        <Link to="/app/how">How it works</Link>
      </Empty>
    );
  }
  if (loading && !snapshot) return <p className="muted">Reading the chain…</p>;
  if (!protocol || !snapshot) {
    return (
      <Empty title="The chain could not be read">
        <p className="muted">{error ?? "Try again in a moment."}</p>
      </Empty>
    );
  }
  return (
    <>
      {error && <div className="note err" role="alert">Showing the last reading. The latest could not be fetched: {error}</div>}
      {children({ protocol, snapshot, now })}
    </>
  );
}
