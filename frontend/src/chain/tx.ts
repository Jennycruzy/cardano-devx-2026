import type { BuiltTx } from "@meshsdk/core";
import type { Provider } from "@off/context";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Wait until a submitted transaction's outputs can be read. */
export async function confirm(provider: Provider, txHash: string, timeoutMs = 180_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if ((await provider.fetchUTxOs(txHash)).length > 0) return;
    } catch {
      // not indexed yet
    }
    await wait(2500);
  }
  throw new Error(`The transaction ${txHash} was submitted but is not confirmed yet. Check the explorer.`);
}

/** Sign and submit a built transaction, then wait for it. Returns its hash. */
export async function signAndSend(built: BuiltTx, provider: Provider): Promise<string> {
  await built.sign();
  await built.submit();
  await confirm(provider, built.txHash);
  return built.txHash;
}

/** A readable message for the errors the builders and the network throw. */
export function explain(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e);
  if (/insufficient|not enough|balance/i.test(text)) return "Not enough test ADA in this wallet for that. Use Get test ADA.";
  if (/user declined|declined|rejected|cancel/i.test(text) && /sign|user/i.test(text)) return "Signing was cancelled.";
  if (/BadInputsUTxO|Unknown transaction input|already spent/i.test(text)) return "The chain moved while you were signing. Try again.";
  return text.length > 300 ? text.slice(0, 300) + "…" : text;
}
