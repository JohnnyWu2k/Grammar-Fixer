import weights from "../data/homophone.json";
import type { Suggestion } from "./types";

const learned: Readonly<Record<string, number>> = weights;

// A 6:1 likelihood ratio is required to offer an individual review suggestion.
const threshold = Math.log(6);
export function* homophoneSuggestions(text: string): Generator<Omit<Suggestion, "original" | "id">> {
  for (const { index, 0: observed } of text.matchAll(/[再在]/g)) {
    const score = (learned["L" + text.slice(Math.max(0, index - 2), index)] ?? 0)
      + (learned["R" + text.slice(index + 1, index + 3)] ?? 0);
    if (Math.abs(score) < threshold) continue;
    const candidate = score > 0 ? "再" : "在";
    if (observed !== candidate) yield {
      start: index, end: index + 1, replacements: [candidate], category: "chinese",
      confidence: "medium", reviewOnly: true, message: "本機模型依前後文建議用字，請確認原意。",
    };
  }
}
