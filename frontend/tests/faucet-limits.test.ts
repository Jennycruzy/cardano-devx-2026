// The faucet reads the network address from its own proxy's entry (the last
// X-Forwarded-For value) or the socket, never from the side the client writes,
// and gives out a limited amount of court stake per day.
import { beforeAll, describe, expect, it, vi } from "vitest";

const sends: string[] = [];
vi.mock("@meshsdk/core", () => {
  class P { async fetchAddressUTxOs() { return []; } }
  class MeshWallet { async init() {} }
  class TxBuilder {
    async build(outputs: { address: string }[]) {
      sends.push(outputs[0]!.address);
      return { txHash: "ab".repeat(32), sign: async () => {}, submit: async () => {} };
    }
  }
  return { BlockfrostProvider: P, KoiosProvider: P, MeshWallet, TxBuilder, output: (o: unknown) => o };
});

beforeAll(() => {
  process.env.FAUCET_MNEMONIC = "x ".repeat(24);
  process.env.FAUCET_PER_IP_MAX = "5";
});

const A = "023456789acdefghjkmnpqrstuvwxyz";
const fresh = (i: number) => { let t = ""; let n = i; do { t += A[n % A.length]; n = Math.floor(n / A.length); } while (n > 0); return "addr_test1q" + t.padEnd(8, "z") + "q".repeat(90); };

function call(handler: (req: unknown, res: unknown) => Promise<void>, address: string, xff: string, remote = "203.0.113.9") {
  let status = 0;
  const res = { status: (n: number) => ((status = n), res), json: () => {}, setHeader: () => {} };
  return handler({ method: "POST", body: JSON.stringify({ address }), headers: { "x-forwarded-for": xff }, socket: { remoteAddress: remote } }, res).then(() => status);
}

describe("the faucet limits", () => {
  it("one client forging 20 left-hand X-Forwarded-For values is still one network address, limited to 5", async () => {
    const { default: handler } = await import("../api/faucet");
    const codes: number[] = [];
    for (let i = 0; i < 20; i++) codes.push(await call(handler as never, fresh(i), `10.0.0.${i}, 198.51.100.5`));
    expect(codes.filter((c) => c === 200).length).toBe(5);
    expect(codes.filter((c) => c === 429).length).toBe(15);
    expect(sends.length).toBe(5);
  });
  it("behind a proxy that appends the real address, the forged left value is ignored", async () => {
    const { default: handler } = await import("../api/faucet");
    const before = sends.length;
    for (let i = 100; i < 110; i++) await call(handler as never, fresh(i), `10.9.9.${i}, 198.51.100.7`);
    expect(sends.length - before).toBe(5);
  });
  it("with no proxy header the socket address is the network address", async () => {
    const { default: handler } = await import("../api/faucet");
    const codes: number[] = [];
    const call2 = (address: string) => {
      let status = 0;
      const res = { status: (n: number) => ((status = n), res), json: () => {}, setHeader: () => {} };
      return (handler as never as (a: unknown, b: unknown) => Promise<void>)({ method: "POST", body: JSON.stringify({ address }), headers: {}, socket: { remoteAddress: "192.0.2.77" } }, res).then(() => status);
    };
    for (let i = 300; i < 308; i++) codes.push(await call2(fresh(i)));
    expect(codes.filter((c) => c === 200).length).toBe(5);
  });
  it("control: the same header value is limited to 5", async () => {
    const { default: handler } = await import("../api/faucet");
    const codes: number[] = [];
    for (let i = 200; i < 208; i++) codes.push(await call(handler as never, fresh(i), "192.0.2.1"));
    expect(codes.filter((c) => c === 200).length).toBe(5);
    expect(codes.filter((c) => c === 429).length).toBe(3);
  });
});
