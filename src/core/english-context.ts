import verbTrees from "../data/english-verb-trees.json";
import confidence from "../data/english-verb-confidence.json";
import spellingWeights from "../data/english-spelling-ranker.json";
import { ENGLISH_VERBS } from "../data/english-verbs";
import { VERB_FEATURES, VERB_RANK_BUCKETS, scoreVerb, verbContext, verbFeatures, verbForms } from "./english-verb-ranker";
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

export interface EnglishVerbPolicy {
  contextMargin: number;
  cueMargin: number;
  runnerUpMargin: number;
  minimumConfidence?: number;
  useTrees?: boolean;
  collect?: (range: TextRange, word: string, features: number[]) => void;
}

const defaultVerbPolicy: EnglishVerbPolicy = {
  contextMargin: 0, cueMargin: 0, runnerUpMargin: 0, minimumConfidence: verbTrees.threshold, useTrees: true,
};

// Training exports each leaf as [contribution], each split as [feature, cutoff, left, right].
function treeConfidence(features: number[]): number {
  const values = features.map(Math.fround);
  let score = verbTrees.bias;
  for (const tree of verbTrees.trees) {
    let node = tree[0]!;
    while (node.length > 1) {
      const branch = values[node[0]!]! <= node[1]! ? 2 : 3;
      node = tree[node[branch]!]!;
    }
    score += node[0]!;
  }
  return score;
}

function roleFeatures(role: number): number[] {
  return [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096].map(bit => Number(Boolean(role & bit)));
}

function evidenceFeatures(evidence: Evidence): number[] {
  const { before, center, after, leftPair, rightPair } = evidence;
  return [leftPair, rightPair, Math.min(leftPair, rightPair), before, center, after,
    Math.max(before, center, after), evidence.score];
}
const bareVerbCue = /^(?:to|do|does|did|can|could|may|might|must|will|would|shall|should)(?:n't)?$/;
const perfectCue = /^(?:have|has|had)(?:n't)?$/;
const beCue = /^(?:am|is|are|was|were|be|been|being)(?:n't)?$/;
const timeCue = /^(?:recently|previously|yesterday|now|currently|ago|today|tomorrow)$/;
const sameNumberBe = /^(?:is:was|was:is|are:were|were:are|am:was|was:am)$/;

function slotMask(auxiliary: string): number {
  const [base, participle, ing] = [1, 4, 8];
  const [be, been, being] = [32, 64, 128];
  if (bareVerbCue.test(auxiliary)) return base | be;
  if (perfectCue.test(auxiliary)) return participle | been;
  if (beCue.test(auxiliary)) return participle | ing | being;
  return 0;
}
const modelAdverb = /^(?:not|never|already|yet|also|often|just|still|always|sometimes|usually)$/;
const standardVariants = /^(?:got|gotten|shown|showed|burnt|shined|travelled|travelling|counselled|counselling)$/;

export function readEnglishModel(buffer: ArrayBuffer, verbPolicy = defaultVerbPolicy): EnglishModel {
  const view = new DataView(buffer);
  const format = buffer.byteLength < 16 ? 0 : view.getUint32(0);
  const hasVerbRanker = format === 0x454e3032;
  if (format !== 0x454e3031 && !hasVerbRanker) throw Error("Unknown English context model format");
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
  const rankerStart = tripleStart + tripleCount * 7;
  if (rankerStart + (hasVerbRanker ? VERB_RANK_BUCKETS * 2 : 0) !== buffer.byteLength) {
    throw Error("Invalid English model length");
  }
  const verbWeights = hasVerbRanker
    ? Int16Array.from({ length: VERB_RANK_BUCKETS }, (_, i) => view.getInt16(rankerStart + i * 2, true))
    : undefined;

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
    const base = features.reduce((sum, value, i) => sum + value * weights[i]!, 0);
    const rankedScore = !verb && hasVerbRanker
      ? spellingWeights.reduce((sum, weight, i) => sum + weight * features[i]!, 0) : base;
    return { score: rankedScore, observed: u > 0, leftPair, rightPair, before, center, after };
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
    // A pruned trigram can still have strong support on both sides of the gap.
    const supportedByBothSides = hasVerbRanker && Math.min(best.leftPair, best.rightPair) >= 2
      && Math.min(initial.leftPair, initial.rightPair) === 0;
    if (best.score - initial.score < 0.3
      || (!supportedByBothSides && Math.max(best.before, best.center, best.after) < 0.42)
      || (best.leftPair === 0 && best.rightPair === 0)) return baseline;
    return ranking.slice(0, 3).map(({ word }) => word);
  }

  function* previousVerbChanges(text: string, protectedText: TextRange[]): Generator<Draft> {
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
  function* verbChanges(text: string, protectedText: TextRange[]): Generator<Draft> {
    if (!verbWeights) {
      yield* previousVerbChanges(text, protectedText);
      return;
    }
    const indices = new Int32Array(VERB_FEATURES);
    const chunkPattern = /(?<![\p{Script=Latin}\p{N}_'’])(?:[a-z]+(?:['’][a-z]+)*[ \t]+)*[a-z]+(?:['’][a-z]+)*(?![\p{Script=Latin}\p{N}_'’])/giu;
    for (const chunk of text.matchAll(chunkPattern)) {
      const matches = [...chunk[0].matchAll(/[a-z]+(?:['’][a-z]+)*/gi)];
      if (matches.length < 2) continue;
      const words = matches.map(match => match[0].toLowerCase().replaceAll("’", "'"));
      for (const [i, match] of matches.entries()) {
        const typed = match[0];
        // An isolated capitalized word in prose is often a name or abbreviation.
        if (typed !== typed.toLowerCase() && (i > 0 || !/^[A-Z][a-z]+$/.test(typed))) continue;
        const word = words[i]!;
        const candidates = verbForms(word);
        if (!candidates || standardVariants.test(word)) continue;
        const start = chunk.index + match.index!;
        const range = { start, end: start + typed.length };
        if (isProtected(range, protectedText) || /[-‘’']/u.test(text[start - 1] ?? "")
          || /[-‘’']/u.test(text[range.end] ?? "")) continue;
        const before = words.slice(Math.max(0, i - 4), i);
        const after = words.slice(i + 1, i + 5);
        const previous = before.at(-1) ?? "";
        // Preserve the noun in expressions such as "start work" or "finished work".
        if (word === "work" && verbs.get(previous)?.some(form =>
          /^(?:start|finish|resume|stop)$/.test(form.base))) continue;
        const auxiliary = modelAdverb.test(previous) ? (before.at(-2) ?? "") : previous;
        if (perfectCue.test(auxiliary) && after[0] === "to") continue;
        // A modal, infinitive, perfect or passive cue can constrain the slot.
        // Retain an already compatible form before considering stylistic differences.
        const slot = slotMask(auxiliary);
        if (slot && candidates.some(form => form.word === word && (form.role & slot))) continue;
        if (word === "were" && before.some(token => /^(?:if|wish|suppose|though)$/.test(token))) continue;
        if (word === "being" && before.includes("with")) continue;
        const context = verbContext(before, after);
        const neighbor: Context = [before.at(-2) ?? "", previous, after[0] ?? "", after[1] ?? ""];
        const ranked = candidates.filter(form => !slot || form.word === word || form.role & slot).map(form => {
          verbFeatures(context, form, indices);
          const languageEvidence = score(form.word, neighbor, true);
          return { word: form.word, role: form.role, score: scoreVerb(verbWeights, indices) / 256 + languageEvidence.score * 0.24,
            evidence: languageEvidence };
        }).sort((a, b) => b.score - a.score);
        const best = ranked[0]!;
        const second = ranked[1];
        const original = ranked.find(candidate => candidate.word === word)!;
        const corroborated = best.evidence.center >= 0.50 && original.evidence.center === 0
          || (Math.max(best.evidence.before, best.evidence.after) >= 0.78
            && original.evidence.before === 0 && original.evidence.after === 0);
        const margin = slot ? verbPolicy.cueMargin : verbPolicy.contextMargin - (corroborated ? 1.1 : 0);
        if (best.word === word || !second || best.score - second.score < verbPolicy.runnerUpMargin
          || best.score - original.score < margin) continue;
        // With a compatible subject, a present-to-past change can alter the intended time.
        const changesPresentToPast = /^(?:i|we|you|they)$/.test(previous)
          && verbs.get(word)?.some(form => form.base === word && form.past === best.word);
        if ((changesPresentToPast || sameNumberBe.test(word + ":" + best.word))
          && ![...before, ...after].some(token => timeCue.test(token))) continue;
        if (verbPolicy.collect || verbPolicy.minimumConfidence !== undefined) {
          const features = [
            best.score - original.score, best.score - second.score, best.score, original.score,
            Number(slot !== 0), Number(corroborated), Number(i === 0), Number(i === matches.length - 1),
            Number(perfectCue.test(auxiliary)), Number(bareVerbCue.test(auxiliary)), Number(beCue.test(auxiliary)),
            Number(/^(?:he|she|it|i|we|they|you)$/.test(previous)),
            ...roleFeatures(original.role), ...roleFeatures(best.role),
            ...evidenceFeatures(original.evidence), ...evidenceFeatures(best.evidence),
          ];
          if (verbPolicy.useTrees) {
            const unigram = (w: string) => view.getUint8(uniStart + id(w));
            features.push(unigram(word), unigram(best.word), unigram(previous), unigram(after[0] ?? ""),
              unigram(word) - unigram(best.word), candidates.length, before.length, after.length,
              Number(previous.endsWith("s")), Number(after[0]?.endsWith("s") ?? false),
              Number(modelAdverb.test(previous)), Number(typed !== word));
          }
          verbPolicy.collect?.(range, best.word, features);
          // Explicit legacy policies keep the linear scale used by earlier calibration scripts.
          const logit = verbPolicy.useTrees ? treeConfidence(features)
            : confidence.weights.reduce((sum, weight, j) => sum + weight * features[j]!, confidence.intercept);
          if (logit < (verbPolicy.minimumConfidence ?? -Infinity)) continue;
        }
        yield { ...range, replacements: [matchCase(typed, best.word)], category: "grammar", confidence: "medium",
          reviewOnly: true, message: "本機英文模型依前後文建議動詞形式。" };
      }
    }
  }

  return { rankSpelling, verbChanges };
}
