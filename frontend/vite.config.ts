/// <reference types="vitest" />
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// DEV_FAUCET=<url> sends /api/faucet to a running server.mjs while developing
const faucetProxy: Record<string, any> = process.env.DEV_FAUCET ? { "/api/faucet": { target: process.env.DEV_FAUCET, changeOrigin: true } } : {};
const koiosProxy = {
  "/api/koios": {
    target: "https://preprod.koios.rest",
    changeOrigin: true,
    rewrite: (path: string) => path.replace(/^\/api\/koios/, "/api/v1"),
    configure: (proxy: any) =>
      proxy.on("proxyReq", (r: any) => r.removeHeader("authorization")),
  },
};

// The off-chain package is used from its source, so the page always runs the
// same builders the tests run. Its Mesh imports resolve to this folder's copy.
export default defineConfig({
  plugins: [react()],
  define: { global: "globalThis" },
  optimizeDeps: { esbuildOptions: { define: { global: "globalThis" } } },
  resolve: {
    alias: [
      { find: /^crypto$/, replacement: here("src/shims/crypto.ts") },
      { find: /^vm$/, replacement: here("src/shims/empty.ts") },
      { find: /^stream$/, replacement: here("node_modules/stream-browserify/index.js") },
      { find: /^(util|events|buffer|assert|string_decoder)$/, replacement: here("node_modules/$1/") },
      { find: /^@off\//, replacement: here("../off-chain/src/") },
      { find: /^@meshsdk\/core$/, replacement: here("node_modules/@meshsdk/core") },
      { find: /^@contracts-library\/meshjs$/, replacement: here("node_modules/@contracts-library/meshjs") },
    ],
  },
  // in development and preview, the same pass-through the hosted site has
  server: { fs: { allow: [here("..")] }, proxy: { ...koiosProxy, ...faucetProxy } as Record<string, any> },
  preview: { proxy: koiosProxy },
  build: { target: "es2022", chunkSizeWarningLimit: 4000, commonjsOptions: { strictRequires: true } },
  test: { environment: "node", include: ["src/**/*.test.{ts,tsx}", "tests/**/*.test.ts"] },
});
