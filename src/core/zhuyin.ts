import { beamWordScore, rankZhuyin, type ZhuyinLanguageModel } from "./zhuyin-ranking";
import { ZHUYIN_LEXICON } from "../data/zhuyin";
import { isTone, normalizeKeys, phoneticInputKeys, syllableKeys, toPhonetic } from "./zhuyin-keys";

export { toKeys, toPhonetic } from "./zhuyin-keys";

const MAX_KEYS = 160;
const MAX_WORD_SYLLABLES = 8;
const BEAM_WIDTH = 12;
const CACHE_LIMIT = 384;

interface Entry {
  text: string;
  reading: string;
  tones: string;
  frequency: number;
  score: number;
}

interface Trie {
  children: Map<string, Trie>;
  entries: Entry[];
}

interface Lexicon {
  root: Trie;
  syllables: Set<string>;
  phraseCounts: Map<string, number>;
}

export interface ZhuyinContext {
  before: string;
  after: string;
}

export interface ZhuyinCandidate {
  text: string;
  reading: string;
  score: number;
  syllables: number;
  wordSyllables: number;
  trailingWordSyllables: number;
  strongestWord: number;
  missingTones: number;
  impliedSplits: number;
}

interface BeamCandidate extends ZhuyinCandidate {
  language: number;
}

let lexicon: Lexicon | undefined;
const cache = new Map<string, ZhuyinCandidate[]>();
let learnedCaches = new WeakMap<ZhuyinLanguageModel, typeof cache>();

export function installZhuyinDictionary(data: string): void {
  lexicon = buildLexicon(data);
  cache.clear();
  learnedCaches = new WeakMap();
}

function buildLexicon(data = ""): Lexicon {
  const root: Trie = { children: new Map(), entries: [] };
  const syllables = new Set<string>();
  const phraseCounts = new Map<string, number>();
  function add(text: string, keys: string[], frequency: number, curated = false): void {
    let node = root;
    let tones = "";
    for (const key of keys) {
      const last = key.at(-1);
      const marked = isTone(last);
      const base = marked ? key.slice(0, -1) : key;
      tones += marked ? last ?? "0" : "0";
      syllables.add(base);
      let next = node.children.get(base);
      if (!next) {
        next = { children: new Map(), entries: [] };
        node.children.set(base, next);
      }
      node = next;
    }
    // Log occurrence counts with a token cost make unattested character-by-character
    // readings less attractive than whole words without overwhelming explicit tones.
    const score = Math.log10(1 + frequency) - 6.8
      + (keys.length - 1) * 0.62 + (curated ? 1.3 : 0);
    const index = node.entries.findIndex((entry) => entry.text === text && entry.tones === tones);
    const entry = { text, reading: keys.map(toPhonetic).join(" "), tones, frequency, score };
    const previous = node.entries[index];
    if (!previous) node.entries.push(entry);
    else if (score > previous.score) node.entries[index] = entry;
    if (keys.length >= 2 && keys.length <= 4) {
      phraseCounts.set(text, Math.max(frequency, phraseCounts.get(text) ?? 0));
    }
  }
  for (const line of data.trim().split(/\r?\n/)) {
    if (line.startsWith("#")) continue;
    const [reading, text, count] = line.split("|");
    if (reading && text && count) add(text, reading.split(" "), Number(count));
  }
  for (const line of ZHUYIN_LEXICON.trim().split(/\r?\n/)) {
    const [text, phonetic, weight] = line.split("|");
    if (!text || !phonetic || !weight) throw new Error("Invalid curated lexicon entry.");
    const keys = phonetic.split(/\s+/).map((syllable) => {
      const key = syllableKeys(syllable);
      if (!key) throw new Error("Invalid curated syllable.");
      return key;
    });
    const frequency = Number(weight);
    add(text, keys, frequency * (keys.length === 1 ? 25 : 4), true);
    if (!data && keys.length > 1) Array.from(text).forEach((character, i) => {
      const key = keys[i];
      if (key) add(character, [key], Math.max(5, frequency / 10));
    });
  }
  return { root, syllables, phraseCounts };
}

interface Syllable {
  base: string;
  tone: string;
  end: number;
  impliedSplit: boolean;
}

function inputTone(key: string | undefined): string {
  if (key === "!") return "0"; // A written ˉ explicitly requests first tone.
  if (key === "~") return "7"; // A written dot can precede or follow a syllable.
  return isTone(key) ? key ?? "" : "";
}

function syllablesAt(input: string, start: number, inventory: Set<string>): Syllable[] {
  const edges: Syllable[] = [];
  const leadingDot = input[start] === "~";
  const from = start + Number(leadingDot);
  let longest = from;
  for (let end = from + 1; end <= Math.min(from + 3, input.length); end++) {
    if (inputTone(input[end - 1]) || input[end - 1] === " ") break;
    const base = input.slice(from, end);
    if (!inventory.has(base)) continue;
    longest = end;
    const tone = inputTone(input[end]);
    if (leadingDot && tone && input[end] !== "~") continue;
    const next = end + Number(Boolean(tone) && !leadingDot);
    edges.push({
      base,
      tone: leadingDot ? "7" : tone,
      end: next + Number(input[next] === " "),
      impliedSplit: false,
    });
    if (!leadingDot && input[end] === "~") {
      edges.push({ base, tone: "", end, impliedSplit: false });
    }
  }
  // E.g. fu0 is ㄑㄧㄢ; reading fu + 0 without a tone/space is possible,
  // but less plausible than keeping the intact syllable.
  for (const edge of edges) {
    edge.impliedSplit = !edge.tone && edge.end < longest && input[edge.end - 1] !== " ";
  }
  return edges;
}

interface WordMatch {
  entry: Entry;
  end: number;
  length: number;
  missingTones: number;
  splits: number;
}

function* matchesAt(start: number, root: Trie, edges: Syllable[][]): Generator<WordMatch> {
  const stack = [{ node: root, position: start, tones: [] as string[], splits: 0 }];
  let budget = 800;
  while (stack.length && budget-- > 0) {
    const state = stack.pop()!;
    if (state.tones.length) {
      for (const entry of state.node.entries) {
        let missingTones = 0;
        let valid = true;
        for (let i = 0; i < state.tones.length; i++) {
          if (state.tones[i]) {
            if (state.tones[i] !== entry.tones[i]) {
              valid = false;
              break;
            }
          } else if (entry.tones[i] !== "0") missingTones++;
        }
        if (valid) yield {
          entry, end: state.position, length: state.tones.length,
          missingTones, splits: state.splits,
        };
      }
    }
    if (state.tones.length >= MAX_WORD_SYLLABLES) continue;
    for (const edge of edges[state.position] ?? []) {
      const node = state.node.children.get(edge.base);
      if (node) stack.push({
        node, position: edge.end, tones: [...state.tones, edge.tone],
        splits: state.splits + Number(edge.impliedSplit),
      });
    }
  }
}

function compare(a: BeamCandidate, b: BeamCandidate): number {
  return (b.score + b.language) - (a.score + a.language) || a.impliedSplits - b.impliedSplits
    || a.missingTones - b.missingTones || b.wordSyllables - a.wordSyllables;
}

function insert(beam: BeamCandidate[], candidate: BeamCandidate, width: number): void {
  const last = beam.at(-1);
  if (beam.length === width && last && compare(candidate, last) >= 0) return;
  const duplicate = beam.findIndex((item) => item.text === candidate.text);
  if (duplicate !== -1) {
    const previous = beam[duplicate];
    if (previous && compare(candidate, previous) >= 0) return;
    beam.splice(duplicate, 1);
  }
  const next = beam.findIndex((item) => compare(candidate, item) < 0);
  beam.splice(next < 0 ? beam.length : next, 0, candidate);
  if (beam.length > width) beam.pop();
}

function boundaryScore(counts: Map<string, number>, left: string, right: string): number {
  if (!left || !right) return 0;
  const tail = Array.from(left.slice(-4)).slice(-2);
  const head = Array.from(right.slice(0, 4)).slice(0, 2);
  let best = 0;
  for (let i = 1; i <= tail.length; i++) {
    for (let j = 1; j <= head.length; j++) {
      const count = counts.get(tail.slice(-i).join("") + head.slice(0, j).join(""));
      if (count) best = Math.max(best, Math.min(4, Math.log10(1 + count)) * (0.65 + 0.15 * (i + j)));
    }
  }
  return best;
}

export function decodePhonetic(phonetic: string, context?: ZhuyinContext): ZhuyinCandidate[] {
  if (!/^[ㄅ-ㄩˉˊˇˋ˙ \t　]+$/u.test(phonetic)) return [];
  return decode(phoneticInputKeys(phonetic), context);
}

export function decodeZhuyin(keys: string, context?: ZhuyinContext): ZhuyinCandidate[] {
  if (/[!~！～]/.test(keys)) return [];
  return decode(keys, context);
}

export function zhuyinRankingPool(keys: string, context: ZhuyinContext, model: ZhuyinLanguageModel) {
  const candidates = [...decodeZhuyin(keys, context), ...decode(keys, context, model)];
  return [...new Map(candidates.map(candidate => [candidate.text, candidate])).values()];
}

export function decodeRankedZhuyin(keys: string, context: ZhuyinContext, model: ZhuyinLanguageModel) {
  if (/[!~！～]/.test(keys)) return [];
  return rankZhuyin(model, zhuyinRankingPool(keys, context, model), context);
}

function decode(keys: string, context?: ZhuyinContext, model?: ZhuyinLanguageModel): ZhuyinCandidate[] {
  const input = normalizeKeys(keys).toLowerCase().trim().replace(/[ \t]+/g, " ");
  if (!input || input.replaceAll(" ", "").length > MAX_KEYS
    || !/^[a-z0-9,;./!~ -]+$/.test(input) || /[\r\n]/.test(keys)) return [];
  const extended = Boolean(model?.fourgram);
  const before = (extended ? context?.before.match(/\p{Unified_Ideograph}{1,3}$/u)
    : context?.before.match(/\p{Unified_Ideograph}{1,2}$/u))?.[0] ?? "";
  const after = (extended ? context?.after.match(/^\p{Unified_Ideograph}{1,3}/u)
    : context?.after.match(/^\p{Unified_Ideograph}{1,2}/u))?.[0] ?? "";
  const width = extended ? 20 : BEAM_WIDTH;
  const cacheKey = `${before}|${input}|${after}`;
  const results = model ? learnedCaches.get(model) ?? new Map<string, ZhuyinCandidate[]>() : cache;
  if (model) learnedCaches.set(model, results);
  const cached = results.get(cacheKey);
  if (cached) {
    results.delete(cacheKey);
    results.set(cacheKey, cached);
    return cached;
  }
  const { root, syllables, phraseCounts } = lexicon ??= buildLexicon();
  const edges = Array.from(input, (_, start) => syllablesAt(input, start, syllables));
  const states: BeamCandidate[][] = [];
  const wordScores = new Map<string, number>();
  states[0] = [{
    text: "", reading: "", score: 0, language: 0, syllables: 0, wordSyllables: 0,
    trailingWordSyllables: 0, strongestWord: 0, missingTones: 0, impliedSplits: 0,
  }];
  for (let start = 0; start < input.length; start++) {
    const prefixes = states[start];
    if (!prefixes?.length) continue;
    for (const match of matchesAt(start, root, edges)) {
      const beam = states[match.end] ??= [];
      for (const prefix of prefixes) {
        const candidateText = prefix.text + match.entry.text;
        // Rank across the original Han/phonetic boundaries before trimming the beam.
        const left = !prefix.text ? boundaryScore(phraseCounts, before, match.entry.text)
          : 0.16 * boundaryScore(phraseCounts, prefix.text, match.entry.text);
        const right = match.end === input.length ? boundaryScore(phraseCounts, candidateText, after) : 0;
        let language = prefix.language;
        if (model) {
          const leftContext = extended ? (before + prefix.text).slice(-3) : (prefix.text || before).slice(-2);
          const rightContext = match.end === input.length ? after : "";
          const key = leftContext + "|" + match.entry.text + "|" + rightContext;
          let increment = wordScores.get(key);
          if (increment === undefined) {
            increment = beamWordScore(model, leftContext, match.entry.text, rightContext);
            wordScores.set(key, increment);
          }
          language += increment;
        }
        insert(beam, {
          language,
          text: candidateText,
          reading: prefix.reading ? `${prefix.reading} ${match.entry.reading}` : match.entry.reading,
          score: prefix.score + match.entry.score + left + right - 1.3 * match.missingTones - 2.2 * match.splits,
          syllables: prefix.syllables + match.length,
          wordSyllables: prefix.wordSyllables + (match.length > 1 ? match.length : 0),
          trailingWordSyllables: match.length,
          strongestWord: Math.max(prefix.strongestWord, match.length > 1 ? match.entry.frequency : 0),
          missingTones: prefix.missingTones + match.missingTones,
          impliedSplits: prefix.impliedSplits + match.splits,
        }, width);
      }
    }
  }
  const result = (states[input.length] ?? []).slice(0, model ? width : 5)
    .map(({ language: _, ...candidate }) => candidate);
  if (results.size >= CACHE_LIMIT) {
    const first = results.keys().next().value;
    if (first !== undefined) results.delete(first);
  }
  results.set(cacheKey, result);
  return result;
}
