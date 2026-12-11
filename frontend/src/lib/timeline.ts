import type { State } from "@off/data";

export type Step = {
  key: "asked" | "answered" | "challenged" | "court" | "final";
  title: string;
  /** reached, current, or not applicable on this path */
  status: "done" | "now" | "todo" | "skip";
  detail?: string;
  /** index of the transaction in the question token's history that made this step */
  txIndex?: number;
};

/**
 * The steps of a question and where it stands. The token's history lists one
 * transaction per step in order, so `txIndex` points into it.
 */
export function timelineOf(state: State): Step[] {
  const k = state.kind;
  const how = k === "final" ? state.how : undefined;
  const challenged = k === "disputed" || how === "court" || how === "expired";
  const cancelled = how === "cancelled";
  // a question taken back never had an answer
  const hadAnswer = k === "answered" || k === "disputed" || (k === "final" && !cancelled);

  let i = 0;
  const steps: Step[] = [];
  steps.push({ key: "asked", title: "Asked", status: k === "open" ? "now" : "done", txIndex: i++ });
  if (cancelled) {
    steps.push({ key: "final", title: "Taken back by the asker", status: "done", txIndex: i, detail: "The reward went back and bets are refunded." });
    return steps;
  }
  steps.push({ key: "answered", title: "Answered with a bond", status: k === "open" ? "todo" : k === "answered" ? "now" : hadAnswer ? "done" : "todo", txIndex: hadAnswer ? i++ : undefined });
  steps.push({
    key: "challenged",
    title: "Challenged",
    status: k === "disputed" ? "now" : challenged ? "done" : k === "final" ? "skip" : "todo",
    txIndex: challenged ? i++ : undefined,
    detail: k === "final" && !challenged ? "Nobody challenged it." : undefined,
  });
  steps.push({
    key: "court",
    title: "Court decides",
    status: k === "disputed" ? "now" : challenged && k === "final" ? "done" : k === "final" ? "skip" : "todo",
  });
  steps.push({ key: "final", title: "Final", status: k === "final" ? "done" : "todo", txIndex: k === "final" ? i : undefined });
  return steps;
}
