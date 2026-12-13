import type { BuiltTx } from "@meshsdk/core";
import type { Provider } from "@off/context";
import { landInOrder } from "@off/land";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Wait until a submitted transaction's outputs can be read. */
export async function confirm(provider: Provider, txHash: string, timeoutMs = 180_000, address?: string): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      // an indexer can serve the transaction before its address index has caught up, and the
      // next transaction would be built from a stale view of the wallet
      if (
        (await provider.fetchUTxOs(txHash)).length > 0 &&
        (address === undefined || (await provider.fetchAddressUTxOs(address)).some((u) => u.input.txHash === txHash))
      ) return;
    } catch {
      // not indexed yet
    }
    await wait(2500);
  }
  throw new Error(`The transaction ${txHash} was submitted but is not confirmed yet. Check the explorer.`);
}

/** Sign and submit a built transaction, then wait for it. Returns its hash. */
export async function signAndSend(built: BuiltTx, provider: Provider, address?: string): Promise<string> {
  await built.sign();
  await built.submit();
  await confirm(provider, built.txHash, 180_000, address);
  return built.txHash;
}

/**
 * Sign transactions built on each other's outputs and send them together, the same signed bytes
 * again every few seconds, until all are in a block or the chain's latest block passes `by`.
 * Returns their hashes in order.
 */
export async function signAndSendChain(builts: BuiltTx[], provider: Provider, by: number, address?: string): Promise<string[]> {
  for (const built of builts) await built.sign();
  let lastTip = 0;
  await landInOrder(builts, by, {
    tipTime: async () => {
      try {
        lastTip = Math.max(lastTip, Number((await provider.get("blocks/latest")).time) * 1000);
      } catch {
        // keep the last block seen
      }
      return lastTip;
    },
    seen: async (hash) => {
      try {
        return (await provider.fetchUTxOs(hash)).length > 0;
      } catch {
        return false;
      }
    },
    sleep: async (ms) => { await wait(ms); },
  });
  const last = builts.at(-1)!.txHash;
  // let the wallet's view catch up before the next step is built from it
  await confirm(provider, last, 60_000, address).catch(() => undefined);
  return builts.map((b) => b.txHash);
}

/** A readable message for the errors the builders and the network throw. */
export function explain(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e);
  if (/insufficient|not enough|balance/i.test(text)) return "Not enough test ADA in this wallet for that. Use Get test ADA.";
  if (/user declined|declined|rejected|cancel/i.test(text) && /sign|user/i.test(text)) return "Signing was cancelled.";
  if (/too late to challenge/i.test(text)) return "Too late to challenge this one: a challenge has to reach a block before the window shuts, so challenges stop 90 seconds before the end. A new wrong answer comes along every few minutes.";
  if (/script evaluation failed|Error evaluated/i.test(text)) return "The chain's rules refused that step right now. Its time slot may have shut, or not opened yet, or someone else may have just done it. Refresh the page, look at the timer, and try again.";
  if (/^no block took the challenge/i.test(text)) return "No block came on chain before the challenge window shut, so the challenge did not go through. Your ADA was not spent. A new wrong answer comes along every few minutes.";
  if (/^not in a block before/i.test(text)) return "The count window shut before the chain took the count. The court closes without a result.";
  if (/a tally needs at least one vote/i.test(text)) return "The votes were already counted. Run the next step again.";
  if (/OutsideValidityIntervalUTxO/.test(text)) return "Your clock and the chain disagree by a few seconds. Try again.";
  if (/ledger refused the transaction/i.test(text) && !/OutsideValidity|BadInputs/.test(text)) return "The chain refused that step, most likely because someone else already did it. Refresh and look again.";
  if (/BadInputsUTxO|Unknown transaction input|already spent/i.test(text)) return "The chain moved while you were signing. Try again.";
  return text.length > 300 ? text.slice(0, 300) + "…" : text;
}
