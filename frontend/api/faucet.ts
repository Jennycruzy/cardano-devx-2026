import { BlockfrostProvider, KoiosProvider, MeshWallet, TxBuilder, output } from "@meshsdk/core";

import { DEFAULT_LIMITS, FaucetLedger } from "../src/lib/faucetRules";
import { handleFaucet, limitsFromEnv } from "./_core";

// POST /api/faucet  { address }  ->  { txHash, lovelace, court? }
// Sends a fixed small amount of preprod test ADA (and, when FAUCET_COURT_TOKEN
// is set, the court stake a first challenge and vote need) from the wallet
// whose recovery phrase is in FAUCET_MNEMONIC. The phrase lives only in the
// host's environment settings.

type Req = { method?: string; body?: unknown; headers: Record<string, string | string[] | undefined>; socket?: { remoteAddress?: string } };
type Res = { status: (n: number) => Res; json: (b: unknown) => void; setHeader: (k: string, v: string) => void };

const env = process.env;
const limits = { ...DEFAULT_LIMITS, ...Object.fromEntries(Object.entries(limitsFromEnv(env)).filter(([, v]) => v !== undefined)) };
// kept between calls while the instance stays warm
const ledger = new FaucetLedger(limits);

const LOVELACE = BigInt(env.FAUCET_LOVELACE ?? "100000000");
const COURT_UNIT = env.FAUCET_COURT_TOKEN ?? "";
const STAKE_ADA = 5_000_000n;
const COURT_AMOUNT = BigInt(env.FAUCET_COURT_AMOUNT ?? "300");

function provider() {
  const key = env.BLOCKFROST_KEY ?? env.VITE_BLOCKFROST_KEY;
  if (key) return new BlockfrostProvider(key);
  const url = env.KOIOS_URL ?? env.VITE_KOIOS_URL;
  // the public endpoint by network name; a token, when the host has one, lifts its daily limit
  if (!url || url === "https://preprod.koios.rest/api/v1") {
    return env.KOIOS_TOKEN ? new KoiosProvider("preprod", env.KOIOS_TOKEN as never) : new KoiosProvider("preprod");
  }
  return new KoiosProvider(url as never, (env.KOIOS_TOKEN ?? "") as never);
}

async function send(address: string) {
  if (!env.FAUCET_MNEMONIC) throw new Error("the faucet is not configured");
  const p = provider();
  const wallet = new MeshWallet({
    networkId: 0,
    fetcher: p,
    submitter: p,
    key: { type: "mnemonic", words: env.FAUCET_MNEMONIC.trim().split(/\s+/) },
  });
  await wallet.init();
  const builder = new TxBuilder({ network: "preprod", provider: p });
  // Court stake goes in its own output, so the rest stays plain lovelace: a stake
  // position is seeded from an output that holds nothing else.
  const outputs = COURT_UNIT
    ? [
        output({ address, value: { lovelace: LOVELACE - STAKE_ADA } }),
        output({ address, value: { lovelace: STAKE_ADA, [COURT_UNIT]: COURT_AMOUNT } }),
      ]
    : [output({ address, value: { lovelace: LOVELACE } })];
  const built = await builder.build(outputs, { payer: wallet });
  await built.sign();
  await built.submit();
  return {
    txHash: built.txHash,
    lovelace: LOVELACE.toString(),
    ...(COURT_UNIT ? { court: COURT_AMOUNT.toString() } : {}),
  };
}

export default async function handler(req: Req, res: Res) {
  const forwarded = req.headers["x-forwarded-for"];
  const ip = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(",")[0]?.trim() || req.socket?.remoteAddress || "unknown";
  const body = typeof req.body === "string" ? safeJson(req.body) : (req.body as { address?: unknown } | undefined);
  const p = provider();
  const reply = await handleFaucet(
    { method: req.method ?? "GET", address: body?.address, ip },
    {
      ledger,
      now: () => Date.now(),
      holdsFunds: async (address) => (await p.fetchAddressUTxOs(address)).length > 0,
      send,
    },
  );
  for (const [k, v] of Object.entries(reply.headers ?? {})) res.setHeader(k, v);
  res.status(reply.status).json(reply.body);
}

function safeJson(text: string): { address?: unknown } | undefined {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
