// A small Node server for hosting the app on one machine: it serves the built
// site from dist/ and runs the same two functions the Vercel deployment has
// (/api/faucet and /api/koios), built by `npm run build:server`.
//
//   PORT=8080 node server.mjs
//
// Reads FAUCET_MNEMONIC and the other server settings from the environment
// (see .env.example). A .env file next to this script is read if present.

import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));

// minimal .env reader, so the service needs no extra package
const envFile = join(here, ".env");
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, "utf8").split("\n")) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const dist = resolve(here, "dist");
const load = (name) => import(pathToFileURL(join(here, "dist-api", name)).href).then((m) => m.default);
const faucet = await load("faucet.js");
const koios = await load("[...path].js");

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml", ".json": "application/json", ".png": "image/png", ".ico": "image/x-icon", ".txt": "text/plain",
};

/** Give a plain Node response the few helpers the functions use. */
function wrap(res) {
  res.status = (n) => ((res.statusCode = n), res);
  res.json = (b) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(b));
  };
  res.send = (b) => res.end(b);
  return res;
}

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks).toString("utf8");
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? "/", "http://x");
    if (url.pathname === "/api/faucet") {
      if (req.method === "POST") req.body = await readBody(req);
      return await faucet(req, wrap(res));
    }
    if (url.pathname.startsWith("/api/koios/")) return await koios(req, wrap(res));
    if (url.pathname.startsWith("/api/")) {
      res.statusCode = 404;
      return res.end("not found");
    }
    // the built site, with the page itself for any route the app handles
    let file = normalize(join(dist, url.pathname));
    if (!file.startsWith(dist)) {
      res.statusCode = 403;
      return res.end();
    }
    if (!existsSync(file) || !extname(file)) file = join(dist, "index.html");
    const hashed = file.includes(`${join(dist, "assets")}`);
    res.setHeader("content-type", TYPES[extname(file)] ?? "application/octet-stream");
    res.setHeader("cache-control", hashed ? "public, max-age=31536000, immutable" : "no-cache");
    res.end(readFileSync(file));
  } catch (e) {
    console.error("request failed:", e instanceof Error ? e.message : e);
    if (!res.headersSent) res.statusCode = 500;
    res.end("server error");
  }
});

const port = Number(process.env.PORT ?? 8080);
server.listen(port, "127.0.0.1", () => console.log(`listening on 127.0.0.1:${port}`));
