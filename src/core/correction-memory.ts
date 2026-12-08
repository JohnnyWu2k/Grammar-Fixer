import { isProtected, overlaps, protectedRanges } from "./protected";
import { MAX_SUGGESTIONS, type Edit, type Suggestion } from "./types";

export interface Correction {
  before: string;
  after: string;
  left: string;
  right: string;
  source: "manual" | "rule" | "gemini" | "reverted";
}

export interface SavedCorrection extends Correction {
  id: string;
}

const maxFragment = 24;
const maxContext = 12;
const word = /[\p{L}\p{M}]/u;
const fragment = /^[\p{L}\p{M}\p{N}ˉˊˇˋ˙'’ ,.;/-]*$/u;

function isFragment(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length <= max && fragment.test(value);
}

export function readCorrection(value: unknown): Correction | undefined {
  if (!value || typeof value !== "object") return;
  const { before, after, left, right, source } = value as Partial<Correction>;
  if (!isFragment(before, maxFragment) || !isFragment(after, maxFragment) || !before.trim()
    || !after.trim() || before === after || !isFragment(left, maxContext) || !isFragment(right, maxContext)
    || (source !== "manual" && source !== "rule" && source !== "gemini" && source !== "reverted")) return;
  return { before, after, left, right, source };
}

function context(text: string, start: number, end: number, protectedText: ReturnType<typeof protectedRanges>) {
  // Keep at most one nearby Latin word or four Han characters on each side.
  const left = text.slice(Math.max(0, start - maxContext), start)
    .match(/(?:(?<![a-z])[a-z]{1,10} |\p{Script=Han}{1,4})$/iu)?.[0] ?? "";
  const right = text.slice(end, end + maxContext)
    .match(/^(?: [a-z]{1,10}(?![a-z])|\p{Script=Han}{1,4})/iu)?.[0] ?? "";
  return {
    left: isProtected({ start: start - left.length, end: start }, protectedText) ? "" : left,
    right: isProtected({ start: end, end: end + right.length }, protectedText) ? "" : right,
  };
}

export function makeCorrection(
  text: string, edit: Edit, source: Correction["source"], clearSpelling = false,
  protectedText = protectedRanges(text),
): Correction | undefined {
  const { start, end, original, replacement } = edit;
  if (text.slice(start, end) !== original || isProtected(edit, protectedText)
    || protectedRanges(replacement).length || !word.test(original) || !word.test(replacement)) return;
  const nearby = clearSpelling ? { left: "", right: "" } : context(text, start, end, protectedText);
  return readCorrection({ before: original, after: replacement, ...nearby, source });
}

export function manualCorrection(before: string, after: string): Correction | undefined {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let end = before.length;
  let newEnd = after.length;
  while (end > start && newEnd > start && before[end - 1] === after[newEnd - 1]) {
    end--;
    newEnd--;
  }
  // Pure insertions at the document boundaries are new writing.
  if (start === end && (start === 0 || start === before.length)) return;
  if (start === end && start === newEnd) return;
  // A midword edit should remember the word, not a single changed letter.
  while (start > 0 && /[A-Za-z]/.test(before[start - 1]!)) start--;
  while (end < before.length && newEnd < after.length && /[A-Za-z]/.test(before[end]!)) {
    end++;
    newEnd++;
  }
  return makeCorrection(before, { start, end, original: before.slice(start, end), replacement: after.slice(start, newEnd) }, "manual");
}

function matchesContext(record: Correction, nearby: { left: string; right: string }) {
  return record.left === nearby.left && record.right === nearby.right;
}

// Capture the original direction so a reversal is evidence against that change.
export function manualFeedback(before: string, after: string, records: readonly Correction[]) {
  const edit = manualCorrection(before, after);
  if (!edit) return;
  // A Chinese edit can share characters with its original and produce a narrower diff.
  for (const r of records) {
    if (r.source === "reverted" || before.length - after.length !== r.after.length - r.before.length) continue;
    const at = before.indexOf(r.left + r.after + r.right);
    if (at < 0) continue;
    const start = at + r.left.length;
    if (after === before.slice(0, start) + r.before + before.slice(start + r.after.length)) {
      const nearby = context(after, start, start + r.before.length, protectedRanges(after));
      return { before: r.before, after: r.after, ...nearby, source: "reverted" as const };
    }
  }
  const reverse = records.find(r => r.before === edit.after && r.after === edit.before
    && (matchesContext(r, edit) || (!r.left && !r.right)));
  return reverse && reverse.source !== "reverted"
    ? { ...edit, before: edit.after, after: edit.before, source: "reverted" as const } : edit;
}

export function withCorrectionMemory(
  text: string, rules: readonly Suggestion[], records: readonly Correction[], addPersonal = true,
): Suggestion[] {
  if (!records.length) return [...rules];
  const protectedText = protectedRanges(text);
  const quotations = Array.from(text.matchAll(/「[^」]*(?:」|$)|『[^』]*(?:』|$)|“[^”]*(?:”|$)|"[^"\n]*(?:"|$)/gm), m =>
    ({ start: m.index, end: m.index + m[0].length }));
  const personal: Suggestion[] = [];
  const groups = new Map<string, Correction[]>();
  for (const record of records) {
    const group = groups.get(record.before) ?? [];
    group.push(record);
    groups.set(record.before, group);
  }
  function choices(before: string, start: number, end: number) {
    const nearby = context(text, start, end, protectedText);
    const latest = new Map<string, Correction>();
    for (const record of groups.get(before) ?? []) {
      if (matchesContext(record, nearby) && !latest.has(record.after)) latest.set(record.after, record);
    }
    return latest;
  }
  if (addPersonal) for (const before of groups.keys()) {
    if (personal.length >= MAX_SUGGESTIONS) break;
    for (let start = text.indexOf(before); start >= 0; start = text.indexOf(before, start + before.length)) {
      const end = start + before.length;
      if (/^[A-Za-z]/.test(before) && /[a-z]/i.test(text[start - 1] ?? "")) continue;
      if (/[A-Za-z]$/.test(before) && /[a-z]/i.test(text[end] ?? "")) continue;
      if (isProtected({ start, end }, protectedText) || personal.some(s => overlaps(s, { start, end }))) continue;
      const candidates = [...choices(before, start, end).values()].filter(r => r.source !== "reverted" && (r.left || r.right));
      if (!candidates.length) continue;
      personal.push({ start, end, id: `memory:${start}:${end}`, original: before,
        replacements: candidates.map(r => r.after), category: "memory", confidence: "medium",
        message: "依你的修正記錄建議，請確認用字。" });
      if (personal.length >= MAX_SUGGESTIONS) break;
    }
  }
  return [...personal, ...rules.filter(rule => !personal.some(item => overlaps(item, rule)))]
    .map(s => {
      const history = choices(s.original, s.start, s.end);
      const competingRule = s.category === "memory" && rules.some(rule => overlaps(rule, s)
        && (rule.start !== s.start || rule.end !== s.end || rule.replacements[0] !== s.replacements[0]));
      const conflict = (history.size > 0 && isProtected(s, quotations)) || competingRule || [...history.values()].some(r => r.source === "reverted" ? s.replacements.includes(r.after)
        : r.after !== s.replacements[0]);
      return conflict ? { ...s, reviewOnly: true, confidence: "medium" as const,
        message: "這個用法有不同選擇或曾被改回，請個別確認。" } : s;
    }).sort((a, b) => a.start - b.start || a.end - b.end);
}

export function geminiPreferences(text: string, records: readonly Correction[]) {
  const hints = [];
  const seen = new Set<string>();
  const protectedText = protectedRanges(text);
  for (const { before, after, left, right, source } of records) {
    if (!left && !right) continue;
    const phrase = left + before + right;
    const start = text.indexOf(phrase);
    if (start < 0 || isProtected({ start, end: start + phrase.length }, protectedText)) continue;
    const key = JSON.stringify([phrase, after]);
    if (seen.has(key)) continue;
    seen.add(key);
    hints.push({ phrase, original: before, candidate: after, decision: source === "reverted" ? "reverted" : "accepted" });
    if (hints.length === 6) break;
  }
  return hints;
}
