import { Buffer } from "buffer";

// The off-chain package reads bytes with Buffer; browsers do not have one.
const g = globalThis as unknown as { Buffer?: typeof Buffer };
if (g.Buffer === undefined) g.Buffer = Buffer;

const p = globalThis as unknown as { process?: { env: Record<string, string>; browser?: boolean; version?: string; versions?: object; nextTick?: (f: () => void) => void } };
if (p.process === undefined) {
  p.process = { env: {}, browser: true, version: "v22.0.0", versions: {}, nextTick: (f) => void Promise.resolve().then(f) };
}
