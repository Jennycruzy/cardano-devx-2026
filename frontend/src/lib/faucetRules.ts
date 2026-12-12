// Who may be sent test ADA. Pure, so the same rules run in the serverless
// function and in the tests.

export type FaucetLimits = {
  /** An address is sent funds once per this long. */
  perAddressMs: number;
  /** One network address may ask this many times per `perIpMs`. */
  perIpMax: number;
  perIpMs: number;
  /** The most court stake the faucet gives away in one `courtDayMs`, whoever asks. */
  courtPerDayMax: number;
  courtDayMs: number;
};

export const DEFAULT_LIMITS: FaucetLimits = {
  perAddressMs: 24 * 3600_000,
  perIpMax: 3,
  perIpMs: 3600_000,
  courtPerDayMax: 1500,
  courtDayMs: 24 * 3600_000,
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
  private court: { at: number; amount: number }[] = [];
  /** Called after every change, so a host can keep the ledger across restarts. */
  onChange: (() => void) | undefined;

  constructor(private limits: FaucetLimits = DEFAULT_LIMITS) {}

  /** Whether `amount` more court stake may be given out now, under the daily cap. */
  courtAvailable(amount: number, now: number): boolean {
    const given = this.court.filter((g) => now - g.at < this.limits.courtDayMs).reduce((n, g) => n + g.amount, 0);
    return given + amount <= this.limits.courtPerDayMax;
  }

  recordCourt(amount: number, now: number): void {
    this.court = [...this.court.filter((g) => now - g.at < this.limits.courtDayMs), { at: now, amount }];
    this.onChange?.();
  }

  /** Take back court stake that was never sent. */
  releaseCourt(amount: number, now: number): void {
    const at = this.court.findIndex((g) => g.at === now && g.amount === amount);
    if (at >= 0) this.court.splice(at, 1);
    this.onChange?.();
  }

  snapshot(): { byAddress: [string, number][]; byIp: [string, number[]][]; court: { at: number; amount: number }[] } {
    return { byAddress: [...this.byAddress], byIp: [...this.byIp], court: this.court };
  }

  restore(data: Partial<ReturnType<FaucetLedger["snapshot"]>>): void {
    this.byAddress = new Map(data.byAddress ?? []);
    this.byIp = new Map(data.byIp ?? []);
    this.court = data.court ?? [];
  }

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
    this.onChange?.();
  }

  /** Record a grant after the funds were sent. */
  record(address: string, ip: string, now: number): void {
    this.byAddress.set(address, now);
    this.byIp.set(ip, [...(this.byIp.get(ip) ?? []).filter((t) => now - t < this.limits.perIpMs), now]);
    this.onChange?.();
  }
}
