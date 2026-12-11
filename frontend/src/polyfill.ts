import { Buffer } from "buffer";

// The off-chain package reads bytes with Buffer; browsers do not have one.
const g = globalThis as unknown as { Buffer?: typeof Buffer };
if (g.Buffer === undefined) g.Buffer = Buffer;
