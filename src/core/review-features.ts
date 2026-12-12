import type { RankedHomophone } from "./wiki-context";
import type { ZhuyinLanguageModel } from "./zhuyin-ranking";
import { homophonePolicy } from "./wiki-homophone-ranker";

const frequencies: Readonly<Record<string, number>> = homophonePolicy.frequencies;

// Compare support on both sides, including whether the neighbors form words
// independently. All counts use the same quantized log scale as the ranker.
export function reviewFeatures(text: string, c: RankedHomophone, model: ZhuyinLanguageModel) {
  const i = c.start;
  const a = text.charCodeAt(i - 2) || 0, b = text.charCodeAt(i - 1);
  const d = text.charCodeAt(i + 1), e = text.charCodeAt(i + 2) || 0;
  const prev = model.bigram(a, b), next = model.bigram(d, e);
  function support(letter: string) {
    const x = letter.charCodeAt(0);
    const left = model.bigram(b, x), right = model.bigram(x, d);
    const l = model.trigram(a, b, x), center = model.trigram(b, x, d), r = model.trigram(x, d, e);
    const freq = frequencies[letter] ?? 0;
    return [left,right,l,center,r,Math.max(l,center,r),Math.max(left,right),Math.min(left,right),
      freq, left + right - freq, Math.max(left - prev,right - next), Math.max(l - prev,r - next)];
  }
  const original = support(text[i]!);
  const proposed = support(c.replacement);
  return [c.score,Math.min(40,c.margin),prev,next,frequencies[text[i-1]!] ?? 0,frequencies[text[i+1]!] ?? 0,
    ...original,...proposed,...proposed.map((x,j)=>x-original[j]!)];
}
