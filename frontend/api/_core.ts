import { FaucetLedger, type FaucetLimits } from "../src/lib/faucetRules";

// The faucet's decision and reply, without the network: the caller says how to
// look an address up and how to send, so this runs the same in tests.

export type FaucetDeps = {
  ledger: FaucetLedger;
  holdsFunds: (address: string) => Promise<boolean>;
  send: (address: string) => Promise<{ txHash: string; lovelace: string; court?: string }>;
  now: () => number;
};

export type Reply = { status: number; body: Record<string, unknown>; headers?: Record<string, string> };

export async function handleFaucet(input: { method: string; address: unknown; ip: string }, d: FaucetDeps): Promise<Reply> {
  if (input.method !== "POST") return { status: 405, body: { message: "Use POST." }, headers: { allow: "POST" } };
  const address = typeof input.address === "string" ? input.address.trim() : "";
  const now = d.now();
  // a cheap check first, so a bad address costs no chain lookup
  const early = d.ledger.evaluate({ address, ip: input.ip, now, holdsFunds: false });
  if (!early.ok && early.reason !== "already-funded") return refuse(early);
  let funded: boolean;
  try {
    funded = await d.holdsFunds(address);
  } catch {
    return { status: 502, body: { message: "The chain could not be read. Try again in a moment." } };
  }
  const verdict = d.ledger.evaluate({ address, ip: input.ip, now, holdsFunds: funded });
  if (!verdict.ok) return refuse(verdict);
  // count the request before sending, so two at once cannot both pass
  d.ledger.record(address, input.ip, now);
  try {
    return { status: 200, body: await d.send(address) };
  } catch (e) {
    d.ledger.release(address, input.ip, now);
    return { status: 502, body: { message: `The faucet could not send: ${e instanceof Error ? e.message : String(e)}` } };
  }
}

function refuse(r: Extract<ReturnType<FaucetLedger["evaluate"]>, { ok: false }>): Reply {
  const status = r.reason === "bad-address" ? 400 : r.reason === "already-funded" ? 409 : 429;
  const retry = r.retryAfterMs !== undefined ? { "retry-after": String(Math.ceil(r.retryAfterMs / 1000)) } : undefined;
  return { status, body: { message: r.message, reason: r.reason }, headers: retry };
}

export function limitsFromEnv(env: Record<string, string | undefined>): Partial<FaucetLimits> {
  const num = (v: string | undefined) => (v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Number(v) : undefined);
  return {
    perAddressMs: num(env.FAUCET_PER_ADDRESS_MS),
    perIpMs: num(env.FAUCET_PER_IP_MS),
    perIpMax: num(env.FAUCET_PER_IP_MAX),
  };
}
