import type { BuiltTx } from "@meshsdk/core";
import type { Provider } from "@off/context";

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

/** A readable message for the errors the builders and the network throw. */
export function explain(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e);
  if (/insufficient|not enough|balance/i.test(text)) return "Not enough test ADA in this wallet for that. Use Get test ADA.";
  if (/user declined|declined|rejected|cancel/i.test(text) && /sign|user/i.test(text)) return "Signing was cancelled.";
  if (/script evaluation failed|Error evaluated/i.test(text)) return "That step is not allowed yet: its time has not come on chain, or someone else has just done it. Wait a minute and try again.";
  if (/a tally needs at least one vote/i.test(text)) return "The votes were already counted. Run the next step again.";
  if (/OutsideValidityIntervalUTxO/.test(text)) return "Your clock and the chain disagree by a few seconds. Try again.";
  if (/ledger refused the transaction/i.test(text) && !/OutsideValidity|BadInputs/.test(text)) return "The chain refused that step, most likely because someone else already did it. Refresh and look again.";
  if (/BadInputsUTxO|Unknown transaction input|already spent/i.test(text)) return "The chain moved while you were signing. Try again.";
  return text.length > 300 ? text.slice(0, 300) + "…" : text;
}
