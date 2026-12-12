import review from "../data/review-confidence.json";
import { reviewFeatures } from "./review-features";
import type { RankedHomophone } from "./wiki-context";
import type { ZhuyinLanguageModel } from "./zhuyin-ranking";

export const reviewThreshold = review.threshold;

export function reviewScore(text: string, candidate: RankedHomophone, model: ZhuyinLanguageModel) {
  if (candidate.score < -4) return -Infinity;
  const features = reviewFeatures(text, candidate, model).map(Math.fround);
  let result = review.bias;
  for (const tree of review.trees) {
    let node = tree[0]!;
    while (node.length > 1) {
      const branch = features[node[0]!]! <= node[1]! ? 2 : 3;
      node = tree[node[branch]!]!;
    }
    result += node[0]!;
  }
  return result;
}
