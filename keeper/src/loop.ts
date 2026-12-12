// Running a round again and again, and backing off when the chain's API
// fails.

/** Errors that mean "the service is struggling, wait", not "this step is wrong". */
export function isTransient(error: unknown): boolean {
  const text = String((error as { message?: unknown })?.message ?? error);
  return /\b(429|500|502|503|504)\b|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up|timed? ?out|fetch failed|XMLHttpRequest is not defined|rate.?limit|Too Many Requests|Bad Gateway|Service Unavailable|Gateway Time-?out/i.test(text);
}

/** The wait after `failures` rounds in a row failed: doubling, capped. */
export function backoffMs(failures: number, baseMs: number, maxMs = 10 * 60_000): number {
  if (failures <= 0) return baseMs;
  return Math.min(baseMs * 2 ** failures, maxMs);
}

/** `wakeInMs`: something is due sooner than the next tick, so the next round starts then. */
/** The shortest wait between two rounds. */
const MIN_WAKE_MS = 3_000;

export type Round = () => Promise<{ transient: boolean; wakeInMs?: number }>;

/** Run `round` every `everyMs`, longer after rounds that hit a struggling service. */
export async function runForever(
  round: Round,
  everyMs: number,
  options: { sleep?: (ms: number) => Promise<void>; stop?: () => boolean; log?: (line: string) => void } = {},
): Promise<void> {
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let failures = 0;
  while (!options.stop?.()) {
    let transient = false;
    let wakeInMs: number | undefined;
    try {
      const result = await round();
      transient = result.transient;
      wakeInMs = result.wakeInMs;
    } catch (error) {
      transient = isTransient(error);
      options.log?.(`round failed: ${String((error as { message?: unknown })?.message ?? error)}`);
    }
    failures = transient ? failures + 1 : 0;
    let wait = backoffMs(failures, everyMs);
    if (failures === 0 && wakeInMs !== undefined) wait = Math.min(wait, Math.max(wakeInMs, MIN_WAKE_MS));
    if (failures > 0) options.log?.(`the service is struggling; waiting ${Math.round(wait / 1000)} s`);
    await sleep(wait);
  }
}

/**
 * Try `attempt` again every `everyMs` until it works or `now()` reaches `by`
 * (less `marginMs`). For steps that must land inside a short window. Returns
 * the result, or throws the last error when the window closes.
 */
export async function retryUntil<T>(
  attempt: () => Promise<T>,
  by: number,
  options: { now: () => Promise<number>; sleep?: (ms: number) => Promise<void>; everyMs?: number; marginMs?: number; log?: (line: string) => void; fatal?: (error: unknown) => boolean },
): Promise<T> {
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const everyMs = options.everyMs ?? 3_000;
  const marginMs = options.marginMs ?? 2_000;
  let tries = 0;
  for (;;) {
    tries += 1;
    try {
      return await attempt();
    } catch (error) {
      if (options.fatal?.(error)) throw error;
      const left = by - marginMs - (await options.now());
      options.log?.(`retry ${tries}: ${errorText(error)} (${Math.max(0, Math.round(left / 1000))} s left)`);
      if (left <= everyMs) throw error;
      await sleep(everyMs);
    }
  }
}

/**
 * One line for a log: the error's first line and the first line of each cause
 * under it, so a refusal names the ledger's own reason and not only the wrapper.
 */
export function errorText(error: unknown, maxLength = 600): string {
  const parts: string[] = [];
  const seen = new Set<unknown>();
  let e: unknown = error;
  while (e !== undefined && e !== null && !seen.has(e) && parts.length < 4) {
    seen.add(e);
    const message = typeof e === "object" && "message" in e ? (e as { message?: unknown }).message : e;
    const text = typeof message === "string" ? message : JSON.stringify(message) ?? String(message);
    const first = text.split("\n")[0]!.trim();
    if (first !== "") parts.push(first);
    e = typeof e === "object" ? (e as { cause?: unknown }).cause : undefined;
  }
  const line = parts.join(" <- ");
  return line.length > maxLength ? `${line.slice(0, maxLength)}...` : line;
}
