import detector from "../data/zhuyin-detector.json";
import weights from "../data/zhuyin-ranker.json";
import type { ZhuyinCandidate, ZhuyinContext } from "./zhuyin";

export interface ZhuyinLanguageModel {
  bigram(a: number, b: number): number;
  trigram(a: number, b: number, c: number): number;
  fourgram?(a: number, b: number, c: number, d: number): number;
}

export function withZhuyinFourgrams(base: ZhuyinLanguageModel, buffer: ArrayBuffer): ZhuyinLanguageModel {
  const table = new DataView(buffer);
  if (buffer.byteLength < 8 || table.getUint32(0) !== 0x5a593431) throw Error("Invalid Zhuyin fourgram header");
  const rows = table.getUint32(4);
  if (buffer.byteLength !== 8 + rows * 9) throw Error("Invalid Zhuyin fourgram table length");
  const fourgrams = new Map<string, number>();
  const bigrams = new Map<number, number>();
  const trigrams = new Map<number, number>();
  const remember = (cache: Map<number, number>, key: number, read: () => number) => {
    const current = cache.get(key);
    if (current !== undefined) return current;
    const value = read();
    if (cache.size >= 32_768) cache.clear();
    cache.set(key, value);
    return value;
  };
  return {
    bigram: (a, b) => remember(bigrams, a * 65536 + b, () => base.bigram(a, b)),
    trigram: (a, b, c) => remember(trigrams, (a * 65536 + b) * 65536 + c, () => base.trigram(a, b, c)),
    fourgram(a, b, c, d) {
      const key = String.fromCharCode(a, b, c, d);
      const cached = fourgrams.get(key);
      if (cached !== undefined) return cached;
      const high = a * 65536 + b;
      const low = c * 65536 + d;
      let start = 0;
      let end = rows;
      let score = 0;
      while (start < end) {
        const row = (start + end) >>> 1;
        const offset = 8 + row * 9;
        const hi = table.getUint32(offset);
        const comparison = hi === high ? table.getUint32(offset + 4) - low : hi - high;
        if (comparison === 0) {
          score = table.getUint8(offset + 8);
          break;
        }
        if (comparison < 0) start = row + 1;
        else end = row;
      }
      if (fourgrams.size >= 16_384) fourgrams.clear();
      fourgrams.set(key, score);
      return score;
    },
  };
}

const HAN = /^[一-鿿]+$/;

function before(context?: ZhuyinContext) {
  return context?.before.match(/[一-鿿]{1,3}$/)?.[0] ?? "";
}

function after(context?: ZhuyinContext) {
  return context?.after.match(/^[一-鿿]{1,3}/)?.[0] ?? "";
}

function grams(model: ZhuyinLanguageModel, left: string, text: string, right = "") {
  if (!text || !HAN.test(text)) return [0, 0, 0, 0, 0, 0] as const;
  const span = left + text + right;
  let pair = 0;
  let triple = 0;
  let boundaryPair = 0;
  let boundaryTriple = 0;
  let four = 0;
  let boundaryFour = 0;
  for (let i = Math.max(1, left.length); i < span.length; i++) {
    const onBoundary = i === left.length || i >= left.length + text.length;
    const pairScore = i < left.length + text.length + 1
      ? model.bigram(span.charCodeAt(i - 1), span.charCodeAt(i)) / 53 : 0;
    const tripleScore = i > 1 && i < left.length + text.length + 2
      ? model.trigram(span.charCodeAt(i - 2), span.charCodeAt(i - 1), span.charCodeAt(i)) / 53 : 0;
    const fourScore = i > 2 && model.fourgram
      ? model.fourgram(span.charCodeAt(i - 3), span.charCodeAt(i - 2), span.charCodeAt(i - 1), span.charCodeAt(i)) / 53 : 0;
    if (onBoundary || i < left.length + 3) boundaryFour += fourScore;
    else four += fourScore;
    if (onBoundary) {
      boundaryPair += pairScore;
      boundaryTriple += tripleScore;
    } else {
      pair += pairScore;
      if (i === left.length + 1 && left) boundaryTriple += tripleScore;
      else triple += tripleScore;
    }
  }
  return [pair, triple, boundaryPair, boundaryTriple, four, boundaryFour] as const;
}

// Beam search counts the evidence added by this word, including its left join.
// The final ranker separately learns the relative value of prose outside the span.
export function beamWordScore(model: ZhuyinLanguageModel, left: string, word: string, right: string) {
  const [pair, triple, boundaryPair, boundaryTriple, four, boundaryFour] = grams(model, left.slice(-3), word, right);
  return 0.23 * (pair + boundaryPair) + 0.42 * (triple + boundaryTriple) + 0.4 * (four + boundaryFour);
}

export function rankingFeatures(model: ZhuyinLanguageModel, candidate: ZhuyinCandidate, context?: ZhuyinContext) {
  const [pair, triple, boundaryPair, boundaryTriple, four, boundaryFour] = grams(model, before(context), candidate.text, after(context));
  const internalPairs = Math.max(1, candidate.syllables - 1);
  const internalTriples = Math.max(1, candidate.syllables - 2);
  return [candidate.score, pair, triple, boundaryPair, boundaryTriple, pair / internalPairs,
    triple / internalTriples, candidate.missingTones, candidate.impliedSplits,
    candidate.wordSyllables / candidate.syllables, Math.log10(1 + candidate.strongestWord), candidate.syllables, four, boundaryFour];
}

export function rankZhuyin(
  model: ZhuyinLanguageModel, candidates: ZhuyinCandidate[], context?: ZhuyinContext,
): ZhuyinCandidate[] {
  return candidates.map(candidate => ({
    candidate,
    ranking: rankingFeatures(model, candidate, context).reduce((sum, value, i) => sum + value * (weights[i] ?? 0), 0),
  })).sort((a, b) => b.ranking - a.ranking).map(({ candidate }) => candidate);
}

export function keyboardDetectionFeatures(
  model: ZhuyinLanguageModel, raw: string, candidate: ZhuyinCandidate, context: ZhuyinContext,
) {
  const length = raw.replace(/[ \t]/g, "").length;
  const tokens = raw.trim().split(/[ \t]+/).length;
  const marked = raw.match(/[3467]/g)?.length ?? 0;
  const digits = raw.match(/\d/g)?.length ?? 0;
  const left = before(context);
  const right = after(context);
  const [pair, triple, boundaryPair, boundaryTriple, four, boundaryFour] = grams(model, left, candidate.text, right);
  const syllables = candidate.syllables;
  const normalizer = Math.max(1, syllables - 1);
  return [1, Math.log1p(length), Math.log1p(tokens), marked / syllables, digits / length,
    candidate.score / syllables, candidate.missingTones / syllables, candidate.impliedSplits / syllables,
    candidate.wordSyllables / syllables, Math.log10(1 + candidate.strongestWord),
    pair / normalizer, triple / normalizer, four / normalizer, boundaryPair, boundaryTriple, boundaryFour,
    Number(Boolean(left) && Boolean(right)), Math.log1p(syllables)];
}

export function keyboardDetectionScore(
  model: ZhuyinLanguageModel, raw: string, candidate: ZhuyinCandidate, context: ZhuyinContext,
) {
  return keyboardDetectionFeatures(model, raw, candidate, context)
    .reduce((score, feature, index) => score + feature * (detector.weights[index] ?? 0), 0);
}
