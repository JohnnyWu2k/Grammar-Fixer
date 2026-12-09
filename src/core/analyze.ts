import type { EnglishModel } from "./english-context";
import type { ZhuyinLanguageModel } from "./zhuyin-ranking";
import { contextSuggestions } from "./context-model";
import { findChineseCorrections } from "./chinese";
import { findEnglishGrammar } from "./english-grammar";
import { recoverKeyboard } from "./keyboard-recovery";
import { isProtected, overlaps, protectedRanges } from "./protected";
import { isKnownWord, matchCase, spellingCandidates } from "./spelling";
import { compareSuggestionPriority } from "./suggestion-priority";
import {
  MAX_SUGGESTIONS, MAX_TEXT_LENGTH,
  type AnalysisOptions, type AnalysisResult, type Suggestion,
} from "./types";

type Draft = Omit<Suggestion, "id" | "original">;

const silentH = /^(?:honest|honor|honour|hour|heir)/i;
const consonantVowels = /^(?:universit|uniform|unique|union|units?$|united|unicorn|users?$|use(?:s|d|ful)?$|usual|european|one(?:$|s$)|once$)/i;
const initialisms = new Set([
  "API", "MRI", "FBI", "HTML", "HTTP", "HTTPS", "AI", "XML", "SMS", "SSL",
  "SDK", "CPU", "GPU", "USB", "UI", "UX", "URL", "ID",
]);

function takesAn(word: string): boolean | undefined {
  if (/^(?:NASA|NATO|FIFA|UNESCO|UNICEF|RAM|ROM)$/.test(word)) return false;
  if (/^[A-Z]{2,}$/.test(word)) {
    if (initialisms.has(word)) return /^[AEFHILMNORSX]/.test(word);
    if (isKnownWord(word)) return takesAn(word.toLowerCase());
    // Unfamiliar acronyms can be pronounced as letters or as a word.
    return undefined;
  }
  return silentH.test(word) || (!consonantVowels.test(word) && /^[aeiou]/i.test(word));
}

export function analyze(
  text: string, options: AnalysisOptions = { mode: "auto", spacing: false },
  suggestContext = contextSuggestions,
  zhuyinModel?: ZhuyinLanguageModel,
  englishModel?: EnglishModel,
): AnalysisResult {
  if (text.length > MAX_TEXT_LENGTH) throw new Error("Text exceeds the analysis limit.");
  if (!["auto", "english", "zhuyin"].includes(options.mode)) throw new Error("Unknown analysis mode.");
  const protectedText = protectedRanges(text);
  const drafts: Draft[] = [];
  const add = (draft: Draft) => {
    if (drafts.length < 500 && !isProtected(draft, protectedText)) drafts.push(draft);
  };
  if (options.mode !== "english") {
    drafts.push(...recoverKeyboard(text, options.mode, protectedText, zhuyinModel));
    for (const correction of findChineseCorrections(text, protectedText)) add(correction);
  }
  if (options.mode !== "zhuyin") {
    const keyboardEdits = drafts.filter((draft) => draft.category === "zhuyin");
    const spellingCache = new Map<string, ReturnType<typeof spellingCandidates>>();
    for (const match of text.matchAll(/[A-Za-z]+(?:['’][A-Za-z]+)*/g)) {
      const range = { start: match.index, end: match.index + match[0].length };
      if (isProtected(range, protectedText) || drafts.some((draft) => overlaps(draft, range))) continue;
      // Digits and non-ASCII letters attached to a token may be IDs, not prose.
      const before = text[range.start - 1] ?? "";
      const after = text[range.end] ?? "";
      if (/[0-9_\p{Script=Latin}]/u.test(before) || /[0-9_\p{Script=Latin}]/u.test(after)) continue;
      if (!spellingCache.has(match[0])) spellingCache.set(match[0], spellingCandidates(match[0], englishModel ? 10 : 3));
      const candidate = spellingCache.get(match[0]);
      if (!candidate) continue;
      const replacements = candidate.confidence === "medium" && englishModel
        ? englishModel.rankSpelling(text, range, candidate.replacements) : candidate.replacements;
      if (!replacements.length) continue;
      add({
        ...range, ...candidate, replacements, category: "spelling",
        ...(replacements[0] !== candidate.replacements[0] ? { reviewOnly: true } : {}),
        message: candidate.confidence === "high" ? "常見英文誤拼。" : "與常用字相差一個編輯步驟，也可能是專有名詞。",
      });
    }

    for (const match of text.matchAll(/(?<![\p{L}\p{N}_'])i(?![\p{L}\p{N}_])/gu)) {
      add({
        start: match.index, end: match.index + 1, replacements: ["I"],
        category: "grammar", confidence: "high", message: "英文第一人稱 I 使用大寫。",
      });
    }
    for (const draft of findEnglishGrammar(text, protectedText, keyboardEdits)) add(draft);
    for (const match of text.matchAll(/\b(a|an)([ \t]+)([A-Za-z]+)\b/gi)) {
      const article = match[1];
      const word = match[3];
      if (!article || !word) continue;
      const vowelSound = takesAn(word);
      if (vowelSound === undefined) continue;
      const expected = vowelSound ? "an" : "a";
      if (article.toLowerCase() === expected) continue;
      add({
        start: match.index, end: match.index + article.length,
        replacements: [matchCase(article, expected)],
        category: "grammar", confidence: "high", message: "依常見發音選擇 a／an。",
      });
    }
    for (const match of text.matchAll(/\b(the|a|an|and|or|to|of|in|on|for|with)([ \t]+)\1\b/gi)) {
      add({
        start: match.index, end: match.index + match[0].length,
        replacements: [match[1] ?? ""], category: "grammar", confidence: "high",
        message: "相鄰重複單字；保留一個。",
      });
    }
    for (const match of text.matchAll(/[A-Za-z]{2,}([,;:!?])(?=[A-Za-z])/g)) {
      const start = match.index + match[0].length - 1;
      add({
        start, end: start + 1, replacements: [`${match[1]} `],
        category: "spacing", confidence: "high", message: "英文標點後補上空格。",
      });
    }

    if (options.spacing) {
      for (const match of text.matchAll(/(?<=\p{Script=Han})(?=[A-Za-z0-9])|(?<=[A-Za-z0-9])(?=\p{Script=Han})/gu)) {
        add({
          start: match.index, end: match.index, replacements: [" "],
          category: "spacing", confidence: "high", message: "中文與英數之間補上空格。",
        });
      }
    }
  }

  // Keyboard recovery wins over English rules; longer overlapping fixes win.
  drafts.sort(compareSuggestionPriority);
  const resolved: Draft[] = [];
  for (const draft of drafts) {
    if (!resolved.some((item) => overlaps(item, draft)
      || (item.start === draft.start && item.end === draft.end))) resolved.push(draft);
  }
  let modelLimited = false;
  if (options.homophoneModel && options.mode !== "english" && resolved.length < MAX_SUGGESTIONS) {
    for (const draft of suggestContext(text)) {
      if (isProtected(draft, protectedText) || resolved.some(existing => overlaps(existing, draft))) continue;
      if (resolved.length >= MAX_SUGGESTIONS) { modelLimited = true; break; }
      resolved.push(draft);
    }
  }
  if (englishModel && options.mode !== "zhuyin" && resolved.length < MAX_SUGGESTIONS) {
    for (const candidate of englishModel.verbChanges(text, protectedText)) {
      if (resolved.some(existing => overlaps(existing, candidate))) continue;
      if (resolved.length >= MAX_SUGGESTIONS) { modelLimited = true; break; }
      resolved.push(candidate);
    }
  }
  resolved.sort((a, b) => a.start - b.start || a.end - b.end);
  return {
    suggestions: resolved.slice(0, MAX_SUGGESTIONS).map((draft) => ({
      ...draft, original: text.slice(draft.start, draft.end),
      id: `${draft.category}:${draft.start}:${draft.end}`,
    })),
    limited: modelLimited || resolved.length > MAX_SUGGESTIONS || drafts.length >= 500,
  };
}
