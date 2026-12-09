import { ENGLISH_VERBS } from "../data/english-verbs";
import { matchCase } from "./spelling";
import { isProtected } from "./protected";
import type { Suggestion, TextRange } from "./types";

type Draft = Omit<Suggestion, "id" | "original">;
type Context = readonly [string, string, string, string];

const BASE = 65_536;
const WEIGHT_COUNT = 15;
const verbs = new Map<string, Array<typeof ENGLISH_VERBS[number]>>();
for (const verb of ENGLISH_VERBS) for (const form of new Set(Object.values(verb))) {
  const list = verbs.get(form) ?? [];
  list.push(verb);
  verbs.set(form, list);
}

function nextWords(text: string, start: number, end: number): Context {
  const pattern = /[a-z]+(?:'[a-z]+)*/g;
  const left = text.slice(Math.max(0, start - 96), start).toLowerCase().match(/[a-z' \t]+$/)?.[0];
  const right = text.slice(end, end + 96).toLowerCase().match(/^[a-z' \t]+/)?.[0];
  const before = left?.match(pattern) ?? [];
  const after = right?.match(pattern) ?? [];
  return [before.at(-2) ?? "", before.at(-1) ?? "", after[0] ?? "", after[1] ?? ""];
}

interface Evidence {
  score: number;
  observed: boolean;
  leftPair: number;
  rightPair: number;
  before: number;
  center: number;
  after: number;
}

export interface EnglishModel {
  rankSpelling(text: string, range: TextRange, candidates: string[]): string[];
  verbChanges(text: string, protectedText: TextRange[]): Generator<Draft>;
}

export function readEnglishModel(buffer: ArrayBuffer): EnglishModel {
  const view = new DataView(buffer);
  if (buffer.byteLength < 16 || view.getUint32(0) !== 0x454e3031) throw Error("Unknown English context model format");
  const metadataLength = view.getUint32(4);
  const pairCount = view.getUint32(8);
  const tripleCount = view.getUint32(12);
  const uniStart = 16 + metadataLength;
  if (uniStart > buffer.byteLength) throw Error("Invalid English model metadata length");
  const metadata = JSON.parse(new TextDecoder("utf-8", { fatal: true })
    .decode(new Uint8Array(buffer, 16, metadataLength))) as { vocabulary: unknown; weights: unknown };
  if (!Array.isArray(metadata.vocabulary) || metadata.vocabulary.length >= BASE
    || !metadata.vocabulary.every(word => typeof word === "string" && /^[a-z]+$/.test(word))
    || !Array.isArray(metadata.weights) || metadata.weights.length !== WEIGHT_COUNT
    || !metadata.weights.every(weight => typeof weight === "number" && Number.isFinite(weight))) {
    throw Error("Invalid English model vocabulary or weights");
  }
  const weights: readonly number[] = metadata.weights;
  const ids = new Map<string, number>(metadata.vocabulary.map((word, i) => [word, i + 1]));
  const pairStart = uniStart + metadata.vocabulary.length + 1;
  const tripleStart = pairStart + pairCount * 5;
  if (tripleStart + tripleCount * 7 !== buffer.byteLength) throw Error("Invalid English model length");

  function lookup(key: number, offset: number, count: number, stride: 5 | 7) {
    let low = 0;
    let high = count;
    while (low < high) {
      const middle = (low + high) >>> 1;
      const position = offset + middle * stride;
      const current = stride === 5 ? view.getUint32(position)
        : view.getUint16(position) * BASE * BASE + view.getUint32(position + 2);
      if (current === key) return view.getUint8(position + stride - 1) / 53;
      if (current < key) low = middle + 1;
      else high = middle;
    }
    return 0;
  }

  const pair = (a: number, b: number) => a && b ? lookup(a * BASE + b, pairStart, pairCount, 5) : 0;
  const triple = (a: number, b: number, c: number) =>
    a && b && c ? lookup((a * BASE + b) * BASE + c, tripleStart, tripleCount, 7) : 0;
  const id = (word: string) => ids.get(word.toLowerCase()) ?? 0;

  function score(word: string, context: Context, verb: boolean): Evidence {
    const token = id(word);
    const [a = 0, b = 0, c = 0, d = 0] = context.map(id);
    const u = view.getUint8(uniStart + token) / 53;
    const leftPair = pair(b, token);
    const rightPair = pair(token, c);
    const before = triple(a, b, token);
    const center = triple(b, token, c);
    const after = triple(token, c, d);
    const max = Math.max(before, center, after);
    const kind = Number(verb);
    const features = [u, leftPair, rightPair, before, center, after, Math.min(leftPair, rightPair),
      max, Math.min(before, after), Number(u > 0), kind * u, kind * leftPair,
      kind * rightPair, kind * center, kind * max];
    return { score: features.reduce((sum, value, i) => sum + value * weights[i]!, 0),
      observed: u > 0, leftPair, rightPair, before, center, after };
  }

  function rankSpelling(text: string, range: TextRange, candidates: string[]): string[] {
    const context = nextWords(text, range.start, range.end);
    const ranking = candidates.map(word => ({ word, ...score(word, context, false) }));
    const initial = ranking[0];
    if (!initial) return [];
    ranking.sort((a, b) => b.score - a.score);
    const best = ranking[0]!;
    const typed = score(text.slice(range.start, range.end), context, false);
    if (typed.observed && typed.score > best.score + 0.35
      && Math.max(typed.center, typed.before, typed.after) >= 0.6) return [];
    const baseline = candidates.slice(0, 3);
    if (candidates.length <= 1) return baseline;
    if (best.score - initial.score < 0.3
      || Math.max(best.before, best.center, best.after) < 0.42
      || (best.leftPair === 0 && best.rightPair === 0)) return baseline;
    return ranking.slice(0, 3).map(({ word }) => word);
  }

  function* verbChanges(text: string, protectedText: TextRange[]): Generator<Draft> {
    for (const match of text.matchAll(/(?<![\p{L}\p{N}_'’-])[a-z]{2,}(?![\p{L}\p{N}_'’-])/gu)) {
      const original = match[0];
      const family = verbs.get(original);
      if (family?.length !== 1) continue;
      const start = match.index;
      const range = { start, end: start + original.length };
      if (isProtected(range, protectedText)) continue;
      const context = nextWords(text, start, range.end);
      const [earlier, previous, following, later] = context;
      const auxiliary = /^(?:already|just|never|not|often|recently|always)$/.test(previous) ? earlier : previous;
      const verb = family[0]!;
      let possible: string[];
      const pastCue = /^(?:yesterday|previously)$/.test(following)
        || (/^(?:last|previous)$/.test(following) && /^(?:night|week|month|year|monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/.test(later));
      const likelySubject = /^(?:i|you|he|she|it|we|they)$/.test(previous)
        || (/^(?:the|our|their|his|her|this|that)$/.test(earlier) && /^[a-z]{3,}$/.test(previous));
      const pastContext = pastCue && likelySubject && (original === verb.base || original === verb.third);
      if (/^(?:have|has|had)$/.test(auxiliary)) {
        // “They have work to do” can be possessive have + a noun phrase.
        if (following === "to") continue;
        possible = [verb.participle];
      } else if (/^(?:am|is|are|was|were|be|been|being)$/.test(auxiliary)) possible = [verb.ing, verb.participle];
      else if (/^(?:can|could|will|would|may|might|must|shall|should|do|does|did)$/.test(auxiliary)) {
        possible = [verb.base];
      } else if (pastContext) possible = [verb.past];
      else continue;
      const baseline = score(original, context, true);
      if (possible.includes(original) || baseline.center > 0 || baseline.before > 0) continue;
      const ranked = [...new Set(possible)].map(word => ({ word, ...score(word, context, true) }))
        .sort((a, b) => b.score - a.score);
      const candidate = ranked[0]!;
      const supported = pastContext
        ? candidate.rightPair >= 0.72 && Math.max(candidate.center, candidate.after) >= 0.65
        : candidate.leftPair >= 0.72 && Math.max(candidate.center, candidate.before) >= 0.65;
      if (!candidate.observed || !supported || candidate.score - baseline.score < 0.72
        || candidate.score - (ranked[1]?.score ?? -Infinity) < 0.28) continue;
      yield { ...range, replacements: [matchCase(original, candidate.word)], category: "grammar",
        confidence: "medium", reviewOnly: true, message: "本機英文模型依句中的線索建議動詞形式。" };
    }
  }
  return { rankSpelling, verbChanges };
}
