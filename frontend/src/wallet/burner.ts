import { MeshWallet } from "@meshsdk/core";

// A throwaway wallet made in the browser so a first bet needs no extension.
// Its words live in localStorage. It can be exported and reset.

export const BURNER_KEY = "burner-wallet-words";

export type KeyValueStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const WORDS_OK = new Set([12, 15, 24]);

/** Whether `text` looks like a recovery phrase: 12, 15 or 24 lowercase words. */
export function isPhrase(text: string): boolean {
  const words = text.trim().split(/\s+/);
  return WORDS_OK.has(words.length) && words.every((w) => /^[a-z]+$/.test(w));
}

/** The saved words, or null. */
export function loadWords(store: KeyValueStore): string[] | null {
  const raw = store.getItem(BURNER_KEY);
  if (raw === null || !isPhrase(raw)) return null;
  return raw.trim().split(/\s+/);
}

/** The saved words, making and saving a fresh phrase on first use. */
export function ensureWords(store: KeyValueStore, brew: () => string[] = () => MeshWallet.brew() as string[]): string[] {
  const have = loadWords(store);
  if (have !== null) return have;
  const words = brew();
  store.setItem(BURNER_KEY, words.join(" "));
  return words;
}

/** Forget the wallet. A new one is made on next use. */
export function resetWords(store: KeyValueStore): void {
  store.removeItem(BURNER_KEY);
}

/** Replace the wallet with a phrase the person brings. Throws on text that is not a phrase. */
export function importWords(store: KeyValueStore, text: string): string[] {
  if (!isPhrase(text)) throw new Error("A recovery phrase is 12, 15 or 24 lowercase words.");
  const words = text.trim().split(/\s+/);
  store.setItem(BURNER_KEY, words.join(" "));
  return words;
}

/** Text to download so the wallet can be kept. */
export function exportText(words: string[]): string {
  return `Test wallet recovery phrase (preprod, test ADA only):\n\n${words.join(" ")}\n`;
}
