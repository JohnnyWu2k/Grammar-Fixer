import { reviewScore, reviewThreshold } from "./review-confidence";
import type { ZhuyinLanguageModel } from "./zhuyin-ranking";
import type { Suggestion } from "./types";
import { homophoneFeatures, homophonePolicy, homophoneScore, type HomophoneEvidence } from "./wiki-homophone-ranker";

type Draft = Omit<Suggestion, "id" | "original">;
const HAN = /[一-鿿]/;
const HAN_TEXT = /^[一-鿿]+$/;
const KEY_BASE = 65_536;
const MSG = "本機模型依同音與上下文建議用字，請確認原意。";

export interface RankedHomophone {
  start: number;
  replacement: string;
  score: number;
  margin: number;
}

export interface WikiModel extends ZhuyinLanguageModel {
  readonly homophones: ReadonlyMap<string, string>;
  suggest(text: string): Generator<Draft>;
  rankHomophones(text: string): Generator<RankedHomophone>;
}

export function readWikiModel(buffer: ArrayBuffer, options: { legacy?: boolean } = {}): WikiModel {
  const view = new DataView(buffer);
  if (buffer.byteLength < 16 || view.getUint32(0) !== 0x5a483031) throw Error("Unknown context model format");
  const groupLength = view.getUint32(4);
  const bigrams = view.getUint32(8);
  const trigrams = view.getUint32(12);
  const bigramStart = 16 + groupLength;
  const trigramStart = bigramStart + bigrams * 5;
  if (trigramStart + trigrams * 7 !== buffer.byteLength) throw Error("Invalid context model length");
  const groups: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true })
    .decode(new Uint8Array(buffer, 16, groupLength)));
  if (!groups || typeof groups !== "object" || Array.isArray(groups)) throw Error("Invalid homophones");
  const homophones = new Map<string, string>();
  for (const group of Object.values(groups)) {
    if (typeof group !== "string" || !HAN_TEXT.test(group)) throw Error("Invalid tone group");
    for (const character of group) homophones.set(character, group);
  }

  function lookup(key: number, offset: number, count: number, stride: 5 | 7): number {
    let low = 0;
    let high = count;
    while (low < high) {
      const middle = (low + high) >>> 1;
      const position = offset + middle * stride;
      const found = stride === 5 ? view.getUint32(position)
        : view.getUint16(position) * KEY_BASE * KEY_BASE + view.getUint32(position + 2);
      if (found === key) return view.getUint8(position + stride - 1);
      if (found < key) low = middle + 1;
      else high = middle;
    }
    return 0;
  }

  const pair = (a: number, b: number) => lookup(a * KEY_BASE + b, bigramStart, bigrams, 5);
  const triple = (a: number, b: number, c: number) =>
    lookup((a * KEY_BASE + b) * KEY_BASE + c, trigramStart, trigrams, 7);

  const frequencies: Readonly<Record<string, number>> = homophonePolicy.frequencies;

  function* rankHomophones(text: string): Generator<RankedHomophone> {
    for (let start = 1; start < text.length - 1; start++) {
      const original = text[start]!;
      const group = homophones.get(original);
      if (!group || !HAN.test(text[start - 1]!) || !HAN.test(text[start + 1]!)) continue;
      const left = text.charCodeAt(start - 1);
      const right = text.charCodeAt(start + 1);
      const outerLeft = text.charCodeAt(start - 2) || 0;
      const outerRight = text.charCodeAt(start + 2) || 0;
      const evidence = (code: number): HomophoneEvidence => ({
        bigrams: [pair(left, code), pair(code, right)],
        trigrams: [triple(outerLeft, left, code), triple(left, code, right), triple(code, right, outerRight)],
      });
      const observed = homophoneFeatures(evidence(text.charCodeAt(start)));
      const originalFrequency = frequencies[original] ?? 0;
      let score = -Infinity;
      let runnerUp = -Infinity;
      let replacement = "";
      for (const candidate of group) {
        if (candidate === original) continue;
        const counts = evidence(candidate.charCodeAt(0));
        if (counts.trigrams.every(count => count === 0) && counts.bigrams.some(count => count === 0)) continue;
        const candidateScore = homophoneScore(observed, counts, frequencies[candidate] ?? 0, originalFrequency);
        if (candidateScore > score) {
          runnerUp = score;
          score = candidateScore;
          replacement = candidate;
        } else runnerUp = Math.max(runnerUp, candidateScore);
      }
      if (replacement) yield { start, replacement, score, margin: score - runnerUp };
    }
  }

  const context = {bigram: pair, trigram: triple};

  function* suggestTrained(text: string): Generator<Draft> {
    for (const candidate of rankHomophones(text)) {
      if (reviewScore(text, candidate, context) < reviewThreshold) continue;
      const { start, replacement } = candidate;
      yield { start, end: start + 1, replacements: [replacement], category: "chinese",
        confidence: "medium", reviewOnly: true, message: MSG };
    }
  }

  function* suggestLegacy(text: string): Generator<Draft> {
    for (let start = 1; start < text.length - 1; start++) {
      const original = text[start]!;
      const group = homophones.get(original);
      if (!group || !HAN.test(text[start - 1]!) || !HAN.test(text[start + 1]!)) continue;
      const left = text.charCodeAt(start - 1);
      const right = text.charCodeAt(start + 1);
      const outerLeft = text.charCodeAt(start - 2) || 0;
      const outerRight = text.charCodeAt(start + 2) || 0;
      const current = text.charCodeAt(start);
      // Any observed three-character phrase is evidence to keep the original.
      if (triple(left, current, right) || triple(outerLeft, left, current)
        || triple(current, right, outerRight)) continue;
      const originalPair = Math.min(pair(left, current), pair(current, right));
      let best = 0;
      let next = 0;
      let replacement = "";
      for (const candidate of group.slice(0, 18)) {
        if (candidate === original) continue;
        const code = candidate.charCodeAt(0);
        const center = triple(left, code, right);
        if (center < 64) continue; // Fifteen or more exact contexts in training.
        const surrounding = Math.max(triple(outerLeft, left, code), triple(code, right, outerRight));
        const bilateral = Math.min(pair(left, code), pair(code, right));
        if (bilateral < originalPair + 36 || (surrounding === 0 && center < 86)) continue;
        const score = 2 * center + bilateral + surrounding;
        if (score > best) {
          next = best;
          best = score;
          replacement = candidate;
        } else next = Math.max(next, score);
      }
      if (best && best - next >= 30) yield {
        start, end: start + 1, replacements: [replacement], category: "chinese",
        confidence: "medium", reviewOnly: true, message: MSG,
      };
    }
  }

  return { homophones, bigram: pair, trigram: triple, rankHomophones,
    suggest: options.legacy ? suggestLegacy : suggestTrained };
}
