import ranker from "../data/wiki-homophone-ranker.json";

export interface HomophoneEvidence {
  readonly bigrams: readonly [number, number];
  readonly trigrams: readonly [number, number, number];
}

// Ordering and scaling match model/wiki/train-ranker.py.
function features(evidence: HomophoneEvidence): number[] {
  const [left, right] = evidence.bigrams;
  const [outerLeft, center, outerRight] = evidence.trigrams;
  return [
    left / 16, right / 16, outerLeft / 16, center / 16, outerRight / 16,
    Math.min(left, right) / 16,
    Math.max(outerLeft, center, outerRight) / 16,
    Number(left > 0 && right > 0),
    Number(outerLeft > 0) + Number(center > 0) + Number(outerRight > 0),
  ];
}

export function homophoneScore(original: number[], candidate: HomophoneEvidence, frequency: number, originalFrequency: number): number {
  const values = [
    ...original,
    ...features(candidate),
    frequency / 16,
    originalFrequency / 16,
    Number(candidate.trigrams[1] > 0 && Math.min(...candidate.bigrams) > 0),
  ];
  return values.reduce((total, value, i) => total + value * ranker.weights[i]!, ranker.intercept);
}

export const homophoneFeatures = features;
export const homophonePolicy = ranker;
