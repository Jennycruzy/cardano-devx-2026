import { koiosTarget } from "./_forward";

type Req = AsyncIterable<Uint8Array> & { method?: string; url?: string; headers: Record<string, string | string[] | undefined> };
type Res = { status: (n: number) => Res; send: (b: unknown) => void; setHeader: (k: string, v: string) => void };

// Many visitors read the same chain data, so identical reads within a few seconds share one upstream
// request. Submitting a transaction is never cached. (A server process keeps this; Vercel instances each keep their own.)
const READ_TTL_MS = 8_000;
const reads = new Map<string, { at: number; status: number; type: string; body: Promise<Buffer> }>();

export default async function handler(req: Req, res: Res) {
  const target = koiosTarget(req.url ?? "");
  if (target === null) return void res.status(404).send("not found");
  const method = req.method ?? "GET";
  if (method !== "GET" && method !== "POST") return void res.status(405).send("method not allowed");
  const headers: Record<string, string> = {};
  const ctype = req.headers["content-type"];
  if (typeof ctype === "string") headers["content-type"] = ctype;
  headers.accept = "application/json";
  // the server's own key, when it has one; never one from the page
  if (process.env.KOIOS_TOKEN) headers.authorization = `Bearer ${process.env.KOIOS_TOKEN}`;
  let body: Buffer | undefined;
  if (method === "POST") {
    const chunks: Uint8Array[] = [];
    for await (const c of req) chunks.push(c);
    body = Buffer.concat(chunks);
  }
  const cacheable = !/\/submittx(\?|$)/.test(target);
  const key = `${method} ${target} ${body?.toString("utf8") ?? ""}`;
  const hit = cacheable ? reads.get(key) : undefined;
  if (hit && Date.now() - hit.at < READ_TTL_MS) {
    res.setHeader("content-type", hit.type);
    return void res.status(hit.status).send(await hit.body);
  }
  const upstream = await fetch(target, { method, headers, body: body ? new Uint8Array(body) : undefined });
  const type = upstream.headers.get("content-type") ?? "application/json";
  const payload = Buffer.from(await upstream.arrayBuffer());
  if (cacheable && upstream.status === 200) {
    if (reads.size > 500) reads.clear();
    reads.set(key, { at: Date.now(), status: 200, type, body: Promise.resolve(payload) });
  }
  res.setHeader("content-type", type);
  if (method === "GET") res.setHeader("cache-control", "public, s-maxage=4, stale-while-revalidate=10");
  res.status(upstream.status).send(payload);
}
