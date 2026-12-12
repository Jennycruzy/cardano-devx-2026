import type { Phase } from "./phase";

export type BoardFilter = "all" | "answer" | "challenge" | "court" | "settled" | "lapsed";

/** Whether a live question with this phase belongs under a board filter. Dead questions never show under "all". */
export function inFilter(filter: BoardFilter, ph: Phase): boolean {
  switch (filter) {
    case "settled": return true;
    case "all": return ph !== "lapsed";
    case "lapsed": return ph === "lapsed";
    case "answer": return ph === "answerable" || ph === "waiting";
    case "challenge": return ph === "challengeable" || ph === "closable";
    case "court": return ph.startsWith("court");
  }
}
