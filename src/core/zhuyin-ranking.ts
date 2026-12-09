import weights from "../data/zhuyin-ranker.json";
import type { ZhuyinCandidate, ZhuyinContext } from "./zhuyin";

export interface ZhuyinLanguageModel {
  bigram(a: number, b: number): number;
  trigram(a: number, b: number, c: number): number;
}

const HAN = /^[一-鿿]+$/;

function before(context?: ZhuyinContext) {
  return context?.before.match(/[一-鿿]{1,2}$/)?.[0] ?? "";
}

function after(context?: ZhuyinContext) {
  return context?.after.match(/^[一-鿿]{1,2}/)?.[0] ?? "";
}

function grams(model: ZhuyinLanguageModel, left: string, text: string, right = "") {
  if (!text || !HAN.test(text)) return [0, 0, 0, 0] as const;
  const span = left + text + right;
  let pair = 0;
  let triple = 0;
  let boundaryPair = 0;
  let boundaryTriple = 0;
  for (let i = Math.max(1, left.length); i < span.length; i++) {
    const onBoundary = i === left.length || i >= left.length + text.length;
    const pairScore = i < left.length + text.length + 1
      ? model.bigram(span.charCodeAt(i - 1), span.charCodeAt(i)) / 53 : 0;
    const tripleScore = i > 1
      ? model.trigram(span.charCodeAt(i - 2), span.charCodeAt(i - 1), span.charCodeAt(i)) / 53 : 0;
    if (onBoundary) {
      boundaryPair += pairScore;
      boundaryTriple += tripleScore;
    } else {
      pair += pairScore;
      if (i === left.length + 1 && left) boundaryTriple += tripleScore;
      else triple += tripleScore;
    }
  }
  return [pair, triple, boundaryPair, boundaryTriple] as const;
}

// Beam search counts the evidence added by this word, including its left join.
// The final ranker separately learns the relative value of prose outside the span.
export function beamWordScore(model: ZhuyinLanguageModel, left: string, word: string, right: string) {
  const [pair, triple, boundaryPair, boundaryTriple] = grams(model, left.slice(-2), word, right);
  return 0.23 * (pair + boundaryPair) + 0.42 * (triple + boundaryTriple);
}

export function rankingFeatures(model: ZhuyinLanguageModel, candidate: ZhuyinCandidate, context?: ZhuyinContext) {
  const [pair, triple, boundaryPair, boundaryTriple] = grams(model, before(context), candidate.text, after(context));
  const internalPairs = Math.max(1, candidate.syllables - 1);
  const internalTriples = Math.max(1, candidate.syllables - 2);
  return [candidate.score, pair, triple, boundaryPair, boundaryTriple, pair / internalPairs,
    triple / internalTriples, candidate.missingTones, candidate.impliedSplits,
    candidate.wordSyllables / candidate.syllables, Math.log10(1 + candidate.strongestWord), candidate.syllables];
}

export function rankZhuyin(
  model: ZhuyinLanguageModel, candidates: ZhuyinCandidate[], context?: ZhuyinContext,
): ZhuyinCandidate[] {
  return candidates.map(candidate => ({
    candidate,
    ranking: rankingFeatures(model, candidate, context).reduce((sum, value, i) => sum + value * weights[i]!, 0),
  })).sort((a, b) => b.ranking - a.ranking).map(({ candidate }) => candidate);
}
