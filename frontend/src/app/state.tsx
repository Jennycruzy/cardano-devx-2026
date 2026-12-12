import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { BrowserWallet, MeshWallet, type BuiltTx, type TxWallet } from "@meshsdk/core";
import { courtTokenUnit } from "@off/dao";
import { keyHashOf } from "@off/questions";

import { loadDeployment, type Loaded } from "../chain/deployment";
import { makeProtocol, type Protocol } from "../chain/protocol";
import { readSnapshot, type Snapshot } from "../chain/snapshot";
import { explain, signAndSend, signAndSendChain } from "../chain/tx";
import { ensureWords, exportText, importWords, loadWords, resetWords } from "../wallet/burner";

// ---------------------------------------------------------------- the chain

type ChainState = {
  loaded: Loaded;
  protocol: Protocol | null;
  snapshot: Snapshot | null;
  error: string | null;
  loading: boolean;
  refresh: () => Promise<void>;
  /** Wall-clock ms, ticking every second, for countdowns. */
  now: number;
};

const ChainCtx = createContext<ChainState | null>(null);
export const useChain = () => {
  const c = useContext(ChainCtx);
  if (!c) throw new Error("no chain context");
  return c;
};

// ---------------------------------------------------------------- the wallet

export type Signer = { kind: "burner" | "cip30"; label: string; payer: TxWallet; address: string; keyHash: string };
export type Balances = { lovelace: bigint; court: bigint };
export type TxEntry = { label: string; hash: string; at: number };

type WalletState = {
  signer: Signer | null;
  balances: Balances | null;
  installed: string[];
  busy: string | null;
  txLog: TxEntry[];
  words: string[] | null;
  startBurner: () => Promise<void>;
  connect: (name: string) => Promise<void>;
  disconnect: () => void;
  exportBurner: () => string | null;
  importBurner: (text: string) => Promise<void>;
  resetBurner: () => Promise<void>;
  refreshBalances: () => Promise<void>;
  /** Build, sign and send. Resolves with the hash; throws a readable Error. */
  run: (label: string, build: () => Promise<BuiltTx | BuiltTx[]>, by?: number) => Promise<string>;
  note: (label: string, hash: string) => void;
};

const WalletCtx = createContext<WalletState | null>(null);
export const useWallet = () => {
  const c = useContext(WalletCtx);
  if (!c) throw new Error("no wallet context");
  return c;
};

const LOG_KEY = "tx-log";
const CHOICE_KEY = "wallet-choice";

export function AppProvider({ children }: { children: ReactNode }) {
  const loaded = useMemo(() => loadDeployment(), []);
  const protocol = useMemo(() => (loaded.ok ? makeProtocol(loaded.deployment) : null), [loaded]);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(protocol !== null);
  const [now, setNow] = useState(Date.now());

  const refresh = useCallback(async () => {
    if (!protocol) return;
    try {
      setSnapshot(await readSnapshot(protocol));
      setError(null);
    } catch (e) {
      setError(explain(e));
    } finally {
      setLoading(false);
    }
  }, [protocol]);

  useEffect(() => {
    void refresh();
    const id = setInterval(() => { if (!document.hidden) void refresh(); }, 30_000);
    return () => clearInterval(id);
  }, [refresh]);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // ---- wallet
  const [signer, setSigner] = useState<Signer | null>(null);
  const [balances, setBalances] = useState<Balances | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [words, setWords] = useState<string[] | null>(() => loadWords(localStorage));
  const [txLog, setTxLog] = useState<TxEntry[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(LOG_KEY) ?? "[]");
    } catch {
      return [];
    }
  });
  const installed = useMemo(() => {
    try {
      return BrowserWallet.getInstalledWallets().map((w) => w.name);
    } catch {
      return [];
    }
  }, []);

  const note = useCallback((label: string, hash: string) => {
    setTxLog((log) => {
      const next = [{ label, hash, at: Date.now() }, ...log].slice(0, 40);
      localStorage.setItem(LOG_KEY, JSON.stringify(next));
      return next;
    });
  }, []);

  const toSigner = useCallback(
    async (kind: Signer["kind"], label: string, payer: TxWallet): Promise<Signer> => {
      if (!protocol) throw new Error("There is no deployment to connect to yet.");
      const snap = await protocol.ctx.builder.readPayer(payer);
      return { kind, label, payer, address: snap.changeAddress, keyHash: keyHashOf(snap.changeAddress) };
    },
    [protocol],
  );

  const makeBurner = useCallback(
    async (ws: string[]) => {
      if (!protocol) throw new Error("There is no deployment to connect to yet.");
      const wallet = new MeshWallet({
        networkId: 0,
        fetcher: protocol.provider,
        submitter: protocol.provider,
        key: { type: "mnemonic", words: ws },
      });
      await wallet.init();
      return toSigner("burner", "Test wallet", wallet as unknown as TxWallet);
    },
    [protocol, toSigner],
  );

  const startBurner = useCallback(async () => {
    const ws = ensureWords(localStorage);
    setWords(ws);
    setSigner(await makeBurner(ws));
    localStorage.setItem(CHOICE_KEY, "burner");
  }, [makeBurner]);

  const connect = useCallback(
    async (name: string) => {
      const api = await (window as any).cardano?.[name.toLowerCase()]?.enable();
      if (!api) throw new Error(`${name} did not open. Unlock it and try again.`);
      const net = await api.getNetworkId();
      if (net !== 0) throw new Error(`${name} is on mainnet. Switch it to the preprod test network.`);
      setSigner(await toSigner("cip30", name, api as TxWallet));
      localStorage.setItem(CHOICE_KEY, name);
    },
    [toSigner],
  );

  const disconnect = useCallback(() => {
    setSigner(null);
    setBalances(null);
    localStorage.removeItem(CHOICE_KEY);
  }, []);

  // the burner wallet comes back on its own on the next visit
  const resumed = useRef(false);
  useEffect(() => {
    if (resumed.current || !protocol) return;
    resumed.current = true;
    const choice = localStorage.getItem(CHOICE_KEY);
    if (choice === "burner" && loadWords(localStorage)) void startBurner().catch(() => undefined);
  }, [protocol, startBurner]);

  const refreshBalances = useCallback(async () => {
    if (!protocol || !signer) return;
    try {
      const utxos = await protocol.provider.fetchAddressUTxOs(signer.address);
      const sum = (unit: string) =>
        utxos.reduce((n, u) => n + BigInt(u.output.amount.find((a) => a.unit === unit)?.quantity ?? "0"), 0n);
      setBalances({ lovelace: sum("lovelace"), court: sum(courtTokenUnit(protocol.ctx)) });
    } catch {
      setBalances({ lovelace: 0n, court: 0n });
    }
  }, [protocol, signer]);
  useEffect(() => {
    void refreshBalances();
    const id = setInterval(() => { if (!document.hidden) void refreshBalances(); }, 30_000);
    return () => clearInterval(id);
  }, [refreshBalances]);

  const run = useCallback(
    async (label: string, build: () => Promise<BuiltTx | BuiltTx[]>, by?: number) => {
      if (!protocol) throw new Error("There is no deployment to send to yet.");
      setBusy(label);
      try {
        const built = await build();
        let hash: string;
        if (Array.isArray(built)) {
          // built on each other's outputs: sent together so they can land in one block before `by`
          const hashes = await signAndSendChain(built, protocol.provider, by ?? Date.now() + 180_000, signer?.address);
          hashes.forEach((h) => note(label, h));
          hash = hashes.at(-1)!;
        } else {
          hash = await signAndSend(built, protocol.provider, signer?.address);
          note(label, hash);
        }
        // the transaction is on chain: stop saying we wait for the signature while the page catches up
        setBusy(null);
        await Promise.all([refresh(), refreshBalances()]);
        return hash;
      } catch (e) {
        throw new Error(explain(e));
      } finally {
        setBusy(null);
      }
    },
    [protocol, signer, note, refresh, refreshBalances],
  );

  const exportBurner = useCallback(() => {
    const ws = loadWords(localStorage);
    return ws ? exportText(ws) : null;
  }, []);
  const importBurner = useCallback(
    async (text: string) => {
      const ws = importWords(localStorage, text);
      setWords(ws);
      setSigner(await makeBurner(ws));
      localStorage.setItem(CHOICE_KEY, "burner");
    },
    [makeBurner],
  );
  const resetBurner = useCallback(async () => {
    resetWords(localStorage);
    setWords(null);
    setSigner(null);
    setBalances(null);
    localStorage.removeItem(CHOICE_KEY);
  }, []);

  const chain: ChainState = { loaded, protocol, snapshot, error, loading, refresh, now };
  const wallet: WalletState = {
    signer, balances, installed, busy, txLog, words,
    startBurner, connect, disconnect, exportBurner, importBurner, resetBurner, refreshBalances, run, note,
  };
  return (
    <ChainCtx.Provider value={chain}>
      <WalletCtx.Provider value={wallet}>{children}</WalletCtx.Provider>
    </ChainCtx.Provider>
  );
}
