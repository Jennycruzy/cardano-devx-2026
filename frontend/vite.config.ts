/// <reference types="vitest" />
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// The off-chain package is used from its source, so the page always runs the
// same builders the tests run. Its Mesh imports resolve to this folder's copy.
export default defineConfig({
  plugins: [react()],
  define: { global: "globalThis" },
  resolve: {
    alias: [
      { find: /^@off\//, replacement: here("../off-chain/src/") },
      { find: /^@meshsdk\/core$/, replacement: here("node_modules/@meshsdk/core") },
      { find: /^@contracts-library\/meshjs$/, replacement: here("node_modules/@contracts-library/meshjs") },
    ],
  },
  server: { fs: { allow: [here("..")] } },
  build: { target: "es2022", chunkSizeWarningLimit: 4000 },
  test: { environment: "node", include: ["src/**/*.test.{ts,tsx}", "api/**/*.test.ts"] },
});
