import { diffArrays } from "diff";
import { applyEdits } from "./edits";
import type { Edit, Suggestion } from "./types";
import { toPhonetic } from "./zhuyin-keys";

export function restoreZhuyinKeys(text: string, rules: readonly Suggestion[]): string {
  return applyEdits(text, rules.flatMap(({ category, start, end, original }) =>
    category === "zhuyin" && !/[ㄅ-ㄩ]/u.test(original)
      ? [{ start, end, original, replacement: toPhonetic(original) }] : []));
}

function tokens(text: string): string[] {
  // Keep English words intact and keep Unicode code points together.
  return text.match(/[A-Za-z0-9]+(?:['’][A-Za-z0-9]+)*|[\s\S]/gu) ?? [];
}

export function geminiSuggestions(text: string, corrected: string, rules: readonly Suggestion[]): Suggestion[] {
  const before = tokens(text);
  const after = tokens(corrected);
  // Bound the diff work for a large rewrite. Preserve the unchanged edges in that case.
  let prefix = 0;
  while (prefix < before.length && before[prefix] === after[prefix]) prefix++;
  let end = before.length;
  let correctedEnd = after.length;
  while (end > prefix && correctedEnd > prefix && before[end - 1] === after[correctedEnd - 1]) {
    end--;
    correctedEnd--;
  }
  const removed = before.slice(prefix, end);
  const added = after.slice(prefix, correctedEnd);
  const changes = diffArrays(removed, added, { maxEditLength: 800 }) ?? [
    { value: removed, removed: true }, { value: added, added: true },
  ];
  const edits: Edit[] = [];
  let offset = before.slice(0, prefix).join("").length;
  let edit: Edit | undefined;
  for (const change of changes) {
    const value = change.value.join("");
    if (!change.added && !change.removed) {
      edit = undefined;
      offset += value.length;
      continue;
    }
    if (!edit) {
      edit = { start: offset, end: offset, original: "", replacement: "" };
      edits.push(edit);
    }
    if (change.removed) {
      offset += value.length;
      edit.end = offset;
      edit.original += value;
    } else {
      edit.replacement += value;
    }
  }
  return edits.filter(({ original, replacement }) => original !== replacement).map(({
    start, end, original, replacement,
  }) => {
    const confirmed = rules.some(rule => rule.confidence === "high"
      && rule.start === start && rule.end === end && rule.replacements[0] === replacement);
    return {
      id: `gemini:${start}:${end}`, start, end, original, replacements: [replacement], category: "gemini",
      confidence: confirmed ? "high" : "medium",
      message: confirmed ? "Gemini 與本機規則建議相同。" : "Gemini 建議，請依前後文確認。",
    };
  });
}
