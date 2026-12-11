// Who may be sent test ADA. Pure, so the same rules run in the serverless
// function and in the tests.

export type FaucetLimits = {
  /** An address is sent funds once per this long. */
  perAddressMs: number;
  /** One network address may ask this many times per `perIpMs`. */
  perIpMax: number;
  perIpMs: number;
};

export const DEFAULT_LIMITS: FaucetLimits = {
  perAddressMs: 24 * 3600_000,
  perIpMax: 3,
  perIpMs: 3600_000,
};

export type Refusal =
  | { ok: true }
  | { ok: false; reason: "bad-address" | "already-funded" | "address-limit" | "ip-limit"; message: string; retryAfterMs?: number };

/** A preprod address: bech32 with the test prefix and a plausible length. */
export function isTestAddress(address: string): boolean {
  return /^addr_test1[02-9ac-hj-np-z]{50,110}$/.test(address);
}

/** Remembers recent grants. In memory: a serverless instance forgets, so the on-chain check backs it up. */
export class FaucetLedger {
  private byAddress = new Map<string, number>();
  private byIp = new Map<string, number[]>();

  constructor(private limits: FaucetLimits = DEFAULT_LIMITS) {}

  /** Decide a request. `holdsFunds` is true when the address already has outputs on chain. */
  evaluate(input: { address: string; ip: string; now: number; holdsFunds: boolean }): Refusal {
    const { address, ip, now, holdsFunds } = input;
    if (!isTestAddress(address)) {
      return { ok: false, reason: "bad-address", message: "That is not a preprod address." };
    }
    if (holdsFunds) {
      return { ok: false, reason: "already-funded", message: "That address already holds test ADA, so the faucet keeps its funds for new wallets." };
    }
    const last = this.byAddress.get(address);
    if (last !== undefined && now - last < this.limits.perAddressMs) {
      return {
        ok: false,
        reason: "address-limit",
        message: "That address has already been sent test ADA.",
        retryAfterMs: this.limits.perAddressMs - (now - last),
      };
    }
    const recent = (this.byIp.get(ip) ?? []).filter((t) => now - t < this.limits.perIpMs);
    if (recent.length >= this.limits.perIpMax) {
      return {
        ok: false,
        reason: "ip-limit",
        message: "Too many requests from this network. Try again later.",
        retryAfterMs: this.limits.perIpMs - (now - recent[0]!),
      };
    }
    return { ok: true };
  }

  /** Take back a grant that was never sent, so an honest retry is not refused. */
  release(address: string, ip: string, now: number): void {
    this.byAddress.delete(address);
    const times = this.byIp.get(ip) ?? [];
    const at = times.lastIndexOf(now);
    if (at >= 0) this.byIp.set(ip, [...times.slice(0, at), ...times.slice(at + 1)]);
  }

  /** Record a grant after the funds were sent. */
  record(address: string, ip: string, now: number): void {
    this.byAddress.set(address, now);
    this.byIp.set(ip, [...(this.byIp.get(ip) ?? []).filter((t) => now - t < this.limits.perIpMs), now]);
  }
}
