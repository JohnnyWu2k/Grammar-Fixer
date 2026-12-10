import { ENGLISH_VERBS } from "../data/english-verbs";

export const VERB_RANK_BUCKETS = 1 << 20;
const MASK = VERB_RANK_BUCKETS - 1;

const forms = new Map<string, Set<string>>();
const roles = new Map<string, number>();
for (const family of ENGLISH_VERBS) {
  if (family.base === "be") continue;
  const ordered = [family.base, family.past, family.participle, family.ing, family.third];
  for (const [i, form] of ordered.entries()) {
    roles.set(form, (roles.get(form) ?? 0) | (1 << i));
    const candidates = forms.get(form) ?? new Set<string>();
    for (const candidate of ordered) candidates.add(candidate);
    forms.set(form, candidates);
  }
}
const be = ["be", "been", "being", "am", "is", "are", "was", "were"];
for (const [i, form] of be.entries()) {
  roles.set(form, 1 << (5 + i));
  forms.set(form, new Set(be));
}

interface Form {
  word: string;
  role: number;
  hash: number;
}

function hashWord(word: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < word.length; i++) hash = Math.imul(hash ^ word.charCodeAt(i), 0x01000193);
  return hash;
}

const vocab = new Map<string, Form[]>();
for (const [form, possible] of forms) {
  if (possible.size > 1) vocab.set(form, [...possible].sort().map(word => ({
    word, role: roles.get(word)!, hash: hashWord(word),
  })));
}

export function verbForms(word: string): readonly Form[] | undefined {
  return vocab.get(word);
}

const pronoun = /^(?:i|you|it|he|she|they|we|what|who|which|this|that|these|those|there)$/;
const determiner = /^(?:a|an|the|my|your|their|his|her|our|its|any|some|each|every|no|all|both)$/;
const preposition = /^(?:of|by|from|in|within|on|into|after|before|toward|towards|across|through|over|under|as|at|for|about|with|without)$/;
const conjunction = /^(?:and|or|but|nor|than|because|although|when|if|while|until|unless|since|whether)$/;
const adverb = /^(?:not|never|already|often|just|still|always|sometimes|usually|then|ever|only|also|yet|almost)$/;
const auxiliary = /^(?:am|is|are|was|were|be|been|being|have|has|had|do|does|did|can|could|may|might|must|will|would|shall|should)(?:n't)?$/;

function shape(word: string): number {
  if (!word) return 1;
  if (pronoun.test(word)) return 2;
  if (determiner.test(word)) return 3;
  if (preposition.test(word)) return 4;
  if (conjunction.test(word)) return 5;
  if (auxiliary.test(word)) return 6;
  if (word === "to") return 7;
  if (adverb.test(word) || word.endsWith("ly")) return 8;
  if (word.endsWith("ing")) return 9;
  if (word.endsWith("ed")) return 10;
  if (word.endsWith("s")) return 11;
  return 12;
}

function mix(a: number, b: number): number {
  const x = Math.imul(a ^ b, 0x9e3779b1);
  return x ^ (x >>> 16);
}

export function verbContext(before: readonly string[], after: readonly string[]): readonly number[] {
  const a = before.at(-4) ?? "";
  const b = before.at(-3) ?? "";
  const c = before.at(-2) ?? "";
  const d = before.at(-1) ?? "";
  const e = after[0] ?? "";
  const f = after[1] ?? "";
  const g = after[2] ?? "";
  const h = after[3] ?? "";
  const x = shape(c);
  const y = shape(d);
  const z = shape(e);
  const w = shape(f);
  const [hc, hd, he, hf] = [c, d, e, f].map(hashWord) as [number, number, number, number];
  return [
    0, hd, he, hc, hf, mix(hc, hd), mix(hd, he), mix(he, hf),
    mix(y, z), mix(x, y), mix(z, w), mix(mix(x, y), z),
    mix(hd, z), mix(y, he), mix(y, mix(z, w)), mix(mix(x, y), mix(z, w)),
    hashWord(b), hashWord(g), hashWord(a), hashWord(h),
    mix(mix(hc, hd), he), mix(hd, mix(he, hf)),
  ];
}

export function verbFeatures(context: readonly number[], form: Form, output: Int32Array): void {
  for (let i = 0; i < context.length; i++) {
    const key = mix(i + 1, context[i]!);
    output[i] = mix(key, form.hash) & MASK;
    output[i + context.length] = mix(key, form.role ^ 0x45d9f3b) & MASK;
  }
}

export const VERB_FEATURES = 44;

export function scoreVerb(weights: Float32Array | Int16Array, indices: Int32Array): number {
  let score = 0;
  for (const index of indices) score += weights[index]!;
  return score;
}
