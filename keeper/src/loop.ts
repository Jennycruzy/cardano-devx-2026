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
