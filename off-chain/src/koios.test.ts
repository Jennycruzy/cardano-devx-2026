import { createServer } from "node:http";

import { describe, expect, it } from "vitest";

import { KoiosChain } from "./node.js";

// A local server in Koios's place: it refuses the first request as over the token's limit.
async function serve(answers: number[]) {
  const seen: (string | undefined)[] = [];
  const server = createServer((req, res) => {
    seen.push(req.headers.authorization);
    const status = answers[seen.length - 1] ?? 200;
    if (status !== 200) {
      res.statusCode = status;
      res.end("Exceeded Tier Limit");
      return;
    }
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify([{ block_time: 5, abs_slot: 1, block_no: 2 }]));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const chain = new KoiosChain("preprod", "tok");
  (chain as unknown as { _axiosInstance: { defaults: { baseURL: string } } })._axiosInstance.defaults.baseURL = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return { chain, seen, close: () => server.close() };
}

describe("the chain API connection", () => {
  it("sends a request refused for the token's limit again without the token", async () => {
    const s = await serve([429]);
    expect((await s.chain.get("blocks/latest")).time).toBe(5);
    s.close();
    expect(s.seen).toEqual(["Bearer tok", undefined]);
  });

  it("tries a busy server again, and gives up after three more tries", async () => {
    const s = await serve([503, 200]);
    expect((await s.chain.get("blocks/latest")).time).toBe(5);
    s.close();
    const t = await serve([503, 503, 503, 503, 503]);
    await expect(t.chain.get("blocks/latest")).rejects.toThrow();
    t.close();
    expect(t.seen).toHaveLength(4);
  });
});
