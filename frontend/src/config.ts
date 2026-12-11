const env = import.meta.env;

export const NETWORK = (env.VITE_NETWORK as string | undefined) || "preprod";
// Browsers may not call Koios directly (no CORS header), so the page uses this site's own pass-through by default.
export const KOIOS_URL = (env.VITE_KOIOS_URL as string | undefined) || `${globalThis.location?.origin ?? "http://localhost"}/api/koios`;
export const KOIOS_TOKEN = (env.VITE_KOIOS_TOKEN as string | undefined) || "";
export const BLOCKFROST_KEY = (env.VITE_BLOCKFROST_KEY as string | undefined) || "";
export const DEPLOYMENT_FILE = (env.VITE_DEPLOYMENT as string | undefined) || "deployments/preprod.json";
export const FAUCET_URL = (env.VITE_FAUCET_URL as string | undefined) || "/api/faucet";

const EXPLORER = "https://preprod.cardanoscan.io";
export const txUrl = (hash: string) => `${EXPLORER}/transaction/${hash}`;
export const addressUrl = (address: string) => `${EXPLORER}/address/${address}`;
export const tokenUrl = (unit: string) => `${EXPLORER}/token/${unit}`;

export const REPO_URL = "https://github.com/Jennycruzy/cardano-devx-2026";
export const repoDoc = (path: string) => `${REPO_URL}/blob/main/${path}`;
export const DEFILLAMA_HACKS = "https://defillama.com/hacks";
