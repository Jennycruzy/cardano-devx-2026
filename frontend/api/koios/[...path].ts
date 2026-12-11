import { koiosTarget } from "./_forward";

type Req = AsyncIterable<Uint8Array> & { method?: string; url?: string; headers: Record<string, string | string[] | undefined> };
type Res = { status: (n: number) => Res; send: (b: unknown) => void; setHeader: (k: string, v: string) => void };

export default async function handler(req: Req, res: Res) {
  const target = koiosTarget(req.url ?? "");
  if (target === null) return void res.status(404).send("not found");
  const method = req.method ?? "GET";
  if (method !== "GET" && method !== "POST") return void res.status(405).send("method not allowed");
  const headers: Record<string, string> = {};
  const type = req.headers["content-type"];
  if (typeof type === "string") headers["content-type"] = type;
  headers.accept = "application/json";
  // the server's own key, when it has one; never one from the page
  if (process.env.KOIOS_TOKEN) headers.authorization = `Bearer ${process.env.KOIOS_TOKEN}`;
  let body: Buffer | undefined;
  if (method === "POST") {
    const chunks: Uint8Array[] = [];
    for await (const c of req) chunks.push(c);
    body = Buffer.concat(chunks);
  }
  const upstream = await fetch(target, { method, headers, body: body ? new Uint8Array(body) : undefined });
  res.setHeader("content-type", upstream.headers.get("content-type") ?? "application/json");
  if (method === "GET") res.setHeader("cache-control", "public, s-maxage=4, stale-while-revalidate=10");
  res.status(upstream.status).send(Buffer.from(await upstream.arrayBuffer()));
}
