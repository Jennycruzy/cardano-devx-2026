import { createContext, type ReactNode, useCallback, useContext, useState } from "react";
import { txUrl } from "../config";
import { span, short } from "../lib/format";

export const APP_NAME = "Standing Answer";

export function Logo() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#163300" />
      <path d="M9 17l5 5 9-12" fill="none" stroke="#9fe870" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** A circle that empties as the deadline nears. */
export function Ring({ remaining, total, big }: { remaining: number; total: number; big?: boolean }) {
  const r = 22;
  const c = 2 * Math.PI * r;
  const frac = total > 0 ? Math.min(1, Math.max(0, remaining / total)) : 0;
  return (
    <div className={`ring${big ? " big" : ""}${remaining < 60_000 && remaining > 0 ? " low" : ""}`} role="timer" aria-label={`${span(remaining)} left`}>
      <svg viewBox="0 0 50 50">
        <circle className="track" cx="25" cy="25" r={r} />
        <circle className="bar" cx="25" cy="25" r={r} strokeDasharray={c} strokeDashoffset={c * (1 - frac)} />
      </svg>
      <span>{remaining > 0 ? span(remaining) : "0:00"}</span>
    </div>
  );
}

export function Chip({ kind, children }: { kind?: "live" | "warn" | "court" | "void" | "bad"; children: ReactNode }) {
  return <span className={`chip${kind ? " " + kind : ""}`}>{children}</span>;
}

export function TxLink({ hash, label }: { hash: string; label?: string }) {
  return (
    <a href={txUrl(hash)} target="_blank" rel="noreferrer" className="mono">
      {label ?? short(hash, 6)}
    </a>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      {children}
    </div>
  );
}

// ---------------------------------------------------------------- toasts

type Toast = { id: number; text: ReactNode; kind: "ok" | "err" };
const ToastCtx = createContext<{ say: (text: ReactNode, kind?: "ok" | "err") => void } | null>(null);
export const useToast = () => {
  const c = useContext(ToastCtx);
  if (!c) throw new Error("no toast context");
  return c.say;
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const say = useCallback((text: ReactNode, kind: "ok" | "err" = "ok") => {
    const id = Math.random();
    setToasts((t) => [...t, { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === "err" ? 9000 : 6000);
  }, []);
  return (
    <ToastCtx.Provider value={{ say }}>
      {children}
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast${t.kind === "err" ? " err" : ""}`}>
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/** A button that runs an async job, shows a spinner and reports a failure as a toast. */
export function Act({
  children, onClick, kind, disabled, title, small, big, onError,
}: {
  children: ReactNode;
  onClick: () => Promise<unknown>;
  kind?: "dark" | "ghost" | "yes" | "no";
  disabled?: boolean;
  title?: string;
  small?: boolean;
  big?: boolean;
  /** Show a failure next to the button (through the caller) instead of as a toast at the bottom of the page. */
  onError?: (message: string | null) => void;
}) {
  const [working, setWorking] = useState(false);
  const say = useToast();
  return (
    <button
      className={`btn${kind ? " " + kind : ""}${small ? " small" : ""}${big ? " big" : ""}`}
      disabled={disabled || working}
      title={title}
      onClick={async () => {
        setWorking(true);
        onError?.(null);
        try {
          await onClick();
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          if (onError) onError(msg);
          else say(msg, "err");
        } finally {
          setWorking(false);
        }
      }}
    >
      {working && <i className="spin" />}
      {children}
    </button>
  );
}
