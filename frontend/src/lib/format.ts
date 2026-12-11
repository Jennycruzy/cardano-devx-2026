const LOVELACE = 1_000_000n;

/** "12.5 ADA" from lovelace. Whole numbers drop the decimals. */
export function ada(lovelace: bigint | number): string {
  const v = BigInt(lovelace);
  const whole = v / LOVELACE;
  const frac = (v % LOVELACE).toString().padStart(6, "0").replace(/0+$/, "");
  const grouped = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${grouped}${frac ? "." + frac.slice(0, 2) : ""} ADA`;
}

/** Parse "12.5" (ADA) into lovelace; undefined when it is not a plain amount. */
export function parseAda(text: string): bigint | undefined {
  const m = /^\s*(\d+)(?:\.(\d{1,6}))?\s*$/.exec(text);
  if (!m) return undefined;
  return BigInt(m[1]!) * LOVELACE + BigInt((m[2] ?? "").padEnd(6, "0") || "0");
}

/** "2:41", "1h 05m" or "3d 4h" for a span in ms. */
export function span(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 3600) return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}m`;
  return `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h`;
}

/** "13 Dec 2026, 14:00 UTC" */
export function utc(ms: number): string {
  const d = new Date(ms);
  const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()];
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCDate()} ${mon} ${d.getUTCFullYear()}, ${p(d.getUTCHours())}:${p(d.getUTCMinutes())} UTC`;
}

export const short = (s: string, n = 8) => (s.length <= 2 * n + 1 ? s : `${s.slice(0, n)}…${s.slice(-n)}`);

/** A lovelace amount as plain ADA digits for an input box: "2.5", "5". */
export function adaInput(lovelace: bigint): string {
  const whole = lovelace / LOVELACE;
  const frac = (lovelace % LOVELACE).toString().padStart(6, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : String(whole);
}
