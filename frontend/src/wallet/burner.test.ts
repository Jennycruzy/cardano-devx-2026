import { describe, expect, it } from "vitest";
import { ensureWords, exportText, importWords, isPhrase, loadWords, resetWords } from "./burner";

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};
const twelve = "abandon ability able about above absent absorb abstract absurd abuse access accident".split(" ");

describe("burner wallet", () => {
  it("makes a phrase once and keeps it", () => {
    const s = memory();
    let calls = 0;
    const brew = () => (calls++, twelve);
    expect(ensureWords(s, brew)).toEqual(twelve);
    expect(ensureWords(s, brew)).toEqual(twelve);
    expect(calls).toBe(1);
  });
  it("makes a real 24-word phrase from Mesh", () => {
    const words = ensureWords(memory());
    expect(isPhrase(words.join(" "))).toBe(true);
  });
  it("reset forgets it", () => {
    const s = memory();
    ensureWords(s, () => twelve);
    resetWords(s);
    expect(loadWords(s)).toBeNull();
  });
  it("imports only a phrase", () => {
    const s = memory();
    expect(() => importWords(s, "not a phrase")).toThrow();
    expect(importWords(s, twelve.join("  "))).toEqual(twelve);
    expect(loadWords(s)).toEqual(twelve);
  });
  it("ignores damaged storage", () => {
    const s = memory();
    s.setItem("burner-wallet-words", "garbage");
    expect(loadWords(s)).toBeNull();
  });
  it("exports the words", () => {
    expect(exportText(twelve)).toContain(twelve.join(" "));
  });
});
