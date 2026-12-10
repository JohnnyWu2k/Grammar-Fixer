import { refineChineseCandidate } from "./chinese";
import { isProtected } from "./protected";
import { isKnownWord, spellingCandidates } from "./spelling";
import type { AnalysisOptions, Suggestion, TextRange } from "./types";
import { MAX_SUGGESTIONS } from "./types";
import { decodePhonetic, decodeRankedZhuyin, decodeZhuyin, toPhonetic, type ZhuyinCandidate } from "./zhuyin";
import { normalizeKeys } from "./zhuyin-keys";
import detector from "../data/zhuyin-detector.json";
import { keyboardDetectionScore, type ZhuyinLanguageModel } from "./zhuyin-ranking";

type Recovery = Omit<Suggestion, "id" | "original">;

interface Reading extends TextRange {
  raw: string;
  candidates: ZhuyinCandidate[];
}

const toneKeys = /[3467]/;
const numericSyllable = /^[012589]{1,2}[3467]$/;
const asciiPunctuation = /[,.;]/;
const markedSeparator = /(?<=[3467])[,.;](?=[a-z0-9])(?![3467])/i;
const matchesLongEnding = ({ trailingWordSyllables, missingTones, impliedSplits }: ZhuyinCandidate) =>
  trailingWordSyllables >= 3 && missingTones === 0 && impliedSplits === 0;

function scanKeys(text: string): string {
  return text.replace(/[Ａ-Ｚａ-ｚ０-９　]/g, normalizeKeys);
}

function hasEnglishEvidence(word: string): boolean {
  const core = word.replace(/^[,.;/-]+|[,.;/-]+$/g, "");
  if (isKnownWord(core)) return true;
  if (/^[A-Za-z]+(?:-[A-Za-z]+)+$/.test(core)
    && core.split("-").some(isKnownWord)) return true;
  return /[a-z][A-Z]|[A-Z]{2,}[a-z]/.test(core)
    || (/[A-Z]/.test(core) && !toneKeys.test(core));
}

function isLiteral(raw: string): boolean {
  return /^\d+(?:[.,/-]\d+)*$/.test(raw)
    || /^[A-Z]\d{1,2}$/.test(raw)
    || /^(?:v\d+(?:\.\d+)+|[A-Z]{2,}-\d+|[A-Z0-9]+-\d+-[A-Z0-9]+)$/i.test(raw);
}

export function mayNeedZhuyinDictionary(
  text: string, mode: AnalysisOptions["mode"], protectedText: TextRange[] = [],
): boolean {
  if (mode === "english") return false;
  for (const match of text.matchAll(/[ㄅ-ㄩ]+/gu)) {
    if (!isProtected({ start: match.index, end: match.index + match[0].length }, protectedText)) return true;
  }
  if (mode === "zhuyin") return /[A-Za-z0-9]/.test(scanKeys(text));
  for (const match of scanKeys(text).matchAll(/[A-Za-z0-9,;./-]{2,}/g)) {
    if (!isLiteral(match[0]) && !hasEnglishEvidence(match[0])) return true;
  }
  return false;
}

function suitable(
  candidate: ZhuyinCandidate, raw: string, mode: AnalysisOptions["mode"],
): boolean {
  if (mode === "zhuyin") return true;
  const keys = raw.replace(/\s/g, "");
  if (isLiteral(keys)) return false;
  if (toneKeys.test(keys)) {
    // A marked syllable is useful evidence, but don't suggest long gibberish
    // that could only be decoded by stitching together unlikely characters.
    if (candidate.syllables === 1) return candidate.score >= -5.5;
    if (candidate.impliedSplits > 1) return false;
    if (candidate.wordSyllables === 0) {
      return candidate.syllables <= 2 && candidate.missingTones === 0
        && candidate.impliedSplits === 0 && candidate.score / candidate.syllables >= -2.3;
    }
    return candidate.score / candidate.syllables >= -5.5
      && (candidate.wordSyllables * 2 >= candidate.syllables
        || (candidate.missingTones === 0 && candidate.impliedSplits === 0));
  }
  return keys.length >= 4 && candidate.syllables >= 2
    && candidate.strongestWord >= 45
    && candidate.wordSyllables * 3 >= candidate.syllables * 2
    && (candidate.missingTones * 2 <= candidate.syllables
      || (candidate.wordSyllables === candidate.syllables && candidate.strongestWord >= 300))
    && candidate.impliedSplits <= 1
    && (!/^[a-z]+$/i.test(keys) || spellingCandidates(keys)?.confidence !== "high");
}

function findReading(
  text: string, start: number, end: number, mode: AnalysisOptions["mode"],
): Reading | undefined {
  const get = (from: number, to: number): Reading | undefined => {
    const raw = text.slice(from, to);
    if (!raw || raw.length > 320
      || (raw.length === 1 && (mode !== "zhuyin" || !/[a-z0-9]/i.test(raw)))
      || (mode === "auto" && isLiteral(raw.trim()))) return;
    const candidates = decodeZhuyin(raw, surroundingText(text, from, to))
      .filter((candidate) => suitable(candidate, raw, mode));
    const leading = candidates[0];
    if (leading) return {
      start: from, end: to, raw,
      candidates: mode === "auto" ? candidates.filter((candidate) => leading.score - candidate.score <= 3.6) : candidates,
    };
  };
  const full = get(start, end);
  let left = start;
  let right = end;
  if (asciiPunctuation.test(text[left] ?? "")) left++;
  if (asciiPunctuation.test(text[right - 1] ?? "")) right--;
  const trimmed = (left !== start || right !== end) ? get(left, right) : undefined;
  if (!full) return trimmed;
  // Final comma/period/semicolon may be a phonetic key (ㄝ/ㄡ/ㄤ).
  // Leave it as punctuation if taking it makes an unnecessary extra syllable.
  if (trimmed && trimmed.candidates[0]!.syllables < full.candidates[0]!.syllables
    && trimmed.candidates[0]!.score > full.candidates[0]!.score) return trimmed;
  return full;
}

function surroundingText(text: string, start: number, end: number) {
  return { before: text.slice(Math.max(0, start - 4), start), after: text.slice(end, end + 4) };
}

function isLabeledIdentifier(raw: string, context: ReturnType<typeof surroundingText>): boolean {
  if (!/^[a-z]+[0-9][a-z0-9-]*[0-9]$/i.test(raw)) return false;
  return /(?:型號|序號|料號|識別碼)(?:為|是)?[ \t]*$/.test(context.before)
    || /^[ \t]*(?:型號|序號|料號|識別碼)/.test(context.after);
}

function asSuggestion(reading: Reading, phonetic = toPhonetic(reading.raw)): Recovery {
  const refined = reading.candidates.map((candidate) => refineChineseCandidate(candidate.text));
  const replacements = [...new Set(refined.flat())].slice(0, 5);
  const candidateReadings = Object.fromEntries(reading.candidates
    .filter((candidate) => replacements.includes(candidate.text))
    .map((candidate) => [candidate.text, candidate.reading]));
  const checked = refined.some((candidates, index) =>
    candidates.length > 1 || candidates[0] !== reading.candidates[index]?.text);
  return {
    start: reading.start, end: reading.end,
    replacements, candidateReadings,
    category: "zhuyin", confidence: "medium",
    message: `標準注音：${phonetic}${checked ? "；已依中文用字規則檢查候選。" : ""}`,
  };
}

function contextualKeyboardRuns(
  text: string, protectedText: TextRange[], model: ZhuyinLanguageModel,
): Reading[] {
  const readings: Reading[] = [];
  for (const match of text.matchAll(/[a-z0-9,;./-]+(?:[ \t]+[a-z0-9,;./-]+)*/gi)) {
    const { index: start, 0: raw } = match;
    const end = start + raw.length;
    if (raw.length > 160 || isProtected({ start, end }, protectedText)
      || /[_'’\p{Script=Latin}]/u.test(text[start - 1] ?? "")
      || /[_'’\p{Script=Latin}]/u.test(text[end] ?? "")
      || markedSeparator.test(raw)) continue;
    const tokens = raw.split(/[ \t]+/);
    const context = surroundingText(text, start, end);
    const left = context.before.at(-1) ?? "";
    const right = context.after[0] ?? "";
    const leftHan = /[一-鿿]/.test(left);
    const rightHan = /[一-鿿]/.test(right);
    const marked = raw.match(/[3467]/g)?.length ?? 0;
    const learnedDetection = model.fourgram !== undefined;
    if (learnedDetection && isLabeledIdentifier(raw, context)) continue;
    // Only contextual candidates without definite English or identifier evidence
    // reach the detector. Standalone fragments still use the conservative path.
    if ((!leftHan && !rightHan) || isLiteral(raw)
      || (marked === 0 && (!/^[a-z0-9,;./-]{5,}$/.test(raw) || (!learnedDetection && (!leftHan || !rightHan))))
      || tokens.some(token => /^\d+$/.test(token) && !numericSyllable.test(token))
      || (tokens.length > 1 && tokens.some(token => token.length > 4 || /[A-Z]/.test(token)))
      || (tokens.length === 1 && hasEnglishEvidence(raw))) continue;
    const ranked = decodeRankedZhuyin(raw, context, model)
      .filter(candidate => candidate.syllables >= 2
        && (tokens.length === 1 || candidate.syllables === tokens.length));
    const leading = ranked[0];
    if (learnedDetection && leading
      && keyboardDetectionScore(model, raw, leading, context) >= detector.threshold) {
      readings.push({ start, end, raw, candidates: ranked });
      if (readings.length >= MAX_SUGGESTIONS) break;
      continue;
    }
    const candidates = ranked.filter(candidate => (marked === 0 || candidate.missingTones === 0)
      && candidate.impliedSplits === 0 && candidate.score / candidate.syllables >= -4.6);
    const top = candidates[0];
    if (!top) continue;
    if (marked === 0) {
      const leftTrigram = model.trigram(left.charCodeAt(0), top.text.charCodeAt(0), top.text.charCodeAt(1));
      const length = top.text.length;
      const rightTrigram = model.trigram(top.text.charCodeAt(length - 2), top.text.charCodeAt(length - 1),
        right.charCodeAt(0));
      if (Math.min(leftTrigram, rightTrigram) >= 64) readings.push({ start, end, raw, candidates });
      if (readings.length >= MAX_SUGGESTIONS) break;
      continue;
    }
    const leftPair = leftHan ? model.bigram(left.charCodeAt(0), top.text.charCodeAt(0)) : 0;
    const rightPair = rightHan ? model.bigram(top.text.charCodeAt(top.text.length - 1), right.charCodeAt(0)) : 0;
    if (marked >= 2 ? Math.max(leftPair, rightPair) < 54 : Math.min(leftPair, rightPair) < 64) continue;
    readings.push({ start, end, raw, candidates });
    if (readings.length >= MAX_SUGGESTIONS) break;
  }
  return readings;
}

export function recoverKeyboard(
  text: string, mode: AnalysisOptions["mode"], protectedText: TextRange[],
  model?: ZhuyinLanguageModel,
): Recovery[] {
  // Chinese punctuation is a separator; full-width letters/digits and spaces
  // are normalized without changing offsets.
  const keys = scanKeys(text);
  const tokens = Array.from(keys.matchAll(/[A-Za-z0-9,;./-]+/g));
  const suggestions: Recovery[] = [];
  function suggestReading(reading: Reading, allow?: (candidate: ZhuyinCandidate) => boolean) {
    if (!model) return asSuggestion(reading);
    const context = surroundingText(keys, reading.start, reading.end);
    const bestBaseline = reading.candidates[0]!;
    const candidates = decodeRankedZhuyin(reading.raw, context, model)
      .filter(candidate => suitable(candidate, reading.raw, mode) && (!allow || allow(candidate))
        && (mode !== "auto" || bestBaseline.score - candidate.score <= 3.6));
    return candidates.length
      ? { ...asSuggestion({ ...reading, candidates }), reviewOnly: true }
      : asSuggestion(reading);
  }
  for (const match of text.matchAll(/[ㄅ-ㄩˉˊˇˋ˙]+(?:[ \t　]+[ㄅ-ㄩˉˊˇˋ˙]+)*/gu)) {
    const start = match.index;
    const raw = match[0];
    const end = start + raw.length;
    if (isProtected({ start, end }, protectedText)) continue;
    const candidates = decodePhonetic(raw, surroundingText(text, start, end));
    if (candidates.length) suggestions.push(asSuggestion({ start, end, raw, candidates }, raw));
    if (suggestions.length > MAX_SUGGESTIONS) return suggestions;
  }
  const eligible = (token: RegExpMatchArray & { index: number }, allowNumericSyllable = false) => {
    const { index } = token;
    const raw = token[0];
    const end = index + raw.length;
    if (isProtected({ start: index, end }, protectedText)) return false;
    if (model?.fourgram && mode === "auto" && isLabeledIdentifier(raw, surroundingText(keys, index, end))) return false;
    // Leave contractions, identifiers containing underscores, and accented
    // Latin words intact rather than converting a substring of them.
    if (/[_'’\p{Script=Latin}]/u.test(keys[index - 1] ?? "")
      || /[_'’\p{Script=Latin}]/u.test(keys[end] ?? "")) return false;
    return mode !== "auto" || (!hasEnglishEvidence(raw) && (allowNumericSyllable || !isLiteral(raw)));
  };
  const contextual = mode === "auto" && model ? contextualKeyboardRuns(keys, protectedText, model) : [];
  let nextContextual = 0;
  for (let i = 0; i < tokens.length && suggestions.length <= MAX_SUGGESTIONS; i++) {
    const contextMatch = contextual[nextContextual];
    if (contextMatch && tokens[i]?.index === contextMatch.start) {
      suggestions.push({ ...asSuggestion(contextMatch), reviewOnly: true });
      nextContextual++;
      while (tokens[i + 1] && tokens[i + 1]!.index < contextMatch.end) i++;
      continue;
    }
    const first = tokens[i];
    if (!first || !eligible(first)) continue;
    const raw = first[0];
    // After a completed, marked syllable, punctuation followed by a non-tone
    // is more likely prose punctuation than a standalone ㄝ, ㄡ or ㄤ.
    // Also keep a recognizable English suffix after a marked Zhuyin fragment.
    const separator = markedSeparator.test(raw);
    const englishSuffix = mode === "auto" ? raw.match(/(?<=[3467])[A-Za-z]{3,}$/) : null;
    const suffixReading = englishSuffix?.index !== undefined && isKnownWord(englishSuffix[0])
      ? findReading(keys, first.index, first.index + englishSuffix.index, mode) : undefined;
    if (suffixReading && !separator) {
      const complete = findReading(keys, first.index, first.index + raw.length, mode);
      if (!complete || complete.candidates[0]!.wordSyllables < complete.candidates[0]!.syllables) {
        suggestions.push(suggestReading(suffixReading));
        continue;
      }
    }
    let best: Reading | undefined;
    let bestCheck: ((candidate: ZhuyinCandidate) => boolean) | undefined;
    let last = i;
    for (let j = i; j < Math.min(i + 12, tokens.length); j++) {
      const token = tokens[j];
      if (!token || separator || (contextMatch && token.index >= contextMatch.start)) break;
      const numericContinuation = mode === "auto" && j > i && numericSyllable.test(token[0]);
      if (!eligible(token, numericContinuation)) break;
      const previous = tokens[j - 1];
      if (j > i && previous
        && !/^[ \t]+$/.test(keys.slice(previous.index + previous[0].length, token.index))) break;
      const candidate = findReading(keys, first.index, token.index + token[0].length, mode);
      if (numericContinuation) {
        // 503 can mean ㄓㄢˇ, but don't absorb a separate number unless the
        // leading reading uses it to finish a longer, tone-matching dictionary word.
        if (!candidate?.candidates[0] || !matchesLongEnding(candidate.candidates[0])) break;
        candidate.candidates = candidate.candidates.filter(matchesLongEnding);
      }
      if (candidate) {
        best = candidate;
        bestCheck = numericContinuation ? matchesLongEnding : undefined;
        last = j;
      }
    }
    if (best) {
      suggestions.push(suggestReading(best, bestCheck));
      i = last;
      continue;
    }

    // If ASCII punctuation joined two otherwise valid readings, retry at
    // possible separators. Do not split a successful reading such as vu,4.
    if (raw.length > 160 || isLiteral(raw) || !asciiPunctuation.test(raw)) continue;
    const cuts = Array.from(raw.matchAll(/[,.;]/g), (match) => match.index);
    if (cuts.length > 12) continue;
    const ends = [...cuts, raw.length];
    let start = 0;
    for (let part = 0; part < ends.length; part++) {
      let match: Reading | undefined;
      let nextPart = part;
      for (let end = part; end < ends.length; end++) {
        const boundary = ends[end];
        if (boundary === undefined || boundary <= start) continue;
        const fragment = raw.slice(start, boundary);
        if (separator && markedSeparator.test(fragment)) break;
        if (mode === "auto" && hasEnglishEvidence(fragment)) continue;
        const candidate = findReading(keys, first.index + start, first.index + boundary, mode);
        if (candidate) {
          match = candidate;
          nextPart = end;
        }
      }
      if (match) suggestions.push(suggestReading(match));
      part = nextPart;
      start = (ends[part] ?? raw.length) + 1;
      if (suggestions.length > MAX_SUGGESTIONS) break;
    }
  }
  return suggestions;
}
