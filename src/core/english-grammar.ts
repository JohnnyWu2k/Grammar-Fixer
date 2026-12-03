import { ENGLISH_VERBS } from "../data/english-verbs";
import { isProtected, overlaps } from "./protected";
import { matchCase } from "./spelling";
import type { Suggestion, TextRange } from "./types";

type GrammarDraft = Omit<Suggestion, "id" | "original">;
type Verb = (typeof ENGLISH_VERBS)[number];

const verbsByForm = new Map<string, Verb[]>();
for (const verb of ENGLISH_VERBS) {
  for (const form of new Set([verb.base, verb.third, verb.past, verb.participle, verb.ing])) {
    const verbs = verbsByForm.get(form) ?? [];
    verbs.push(verb);
    verbsByForm.set(form, verbs);
  }
}

const pronouns = /^(?:i|you|we|they|he|she|it)$/;
const singular = /^(?:he|she|it|this|that|everyone|everybody|someone|somebody|anyone|anybody|nobody)$/;
const indefinite = /^(?:everyone|everybody|someone|somebody|anyone|anybody|nobody)$/;
const pastTime = /\b(?:yesterday|last (?:night|week|month|year|monday|tuesday|wednesday|thursday|friday|saturday|sunday)|(?:\d+|two|three|four|five|few|several) (?:days?|weeks?|months?|years?) ago)\b/i;
const pastAtStart = new RegExp(`${pastTime.source}[, \\t]*$`, "i");
const futureAtStart = /\b(?:tomorrow|next (?:week|month|year|monday|tuesday|wednesday|thursday|friday|saturday|sunday))[, \t]*$/i;
const participleAlternatives = new Set(["got", "shown", "showed", "burnt", "shined"]);
const adverb = /^(?:not|never|always|often|usually|sometimes|rarely|still|just|already|ever|really|also|yet|only|probably|certainly)$/;
const plainAuxiliary = /^(?:do|does|did|can|could|will|would|shall|should|may|might|must)$/;
// A base form after have can also be a noun (have lunch), a causative (have
// someone call), or a dialect form. Only repair clearly verbal base forms here.
const perfectBase = /^(?:be|go|come|arrive|become|finish|choose|forget|forgive|receive|return|leave|write)$/;
const continuousBase = /^(?:go|come|arrive|leave|try|wait|learn|listen|stay|die)$/;
const objectComplements = new Set(["let", "make", "help", "see", "watch", "hear", "feel", "notice", "have", "keep", "leave"]);
const subjectNouns = new Map<string, string>();
for (const noun of `
  child:children person:people man:men woman:women boy girl student teacher dog cat book car bus computer
  test result file project device report idea meeting friend colleague customer employee store
  restaurant shop package order train flight letter email message class lesson window app bird
`.trim().split(/\s+/)) {
  const [one = "", many] = noun.split(":");
  subjectNouns.set(one, "it");
  subjectNouns.set(many ?? `${one}${/(?:s|sh|ch|x)$/.test(one) ? "es" : "s"}`, "they");
}

function word(match: RegExpExecArray | RegExpMatchArray): string {
  return match[0].toLowerCase().replaceAll("’", "'");
}

function expectedBe(subject: string, past = false): string {
  if (past) return subject === "i" || singular.test(subject) ? "was" : "were";
  return subject === "i" ? "am" : singular.test(subject) ? "is" : "are";
}

function lastClause(text: string, start: number): string {
  return text.slice(Math.max(0, start - 120), start).split(/[.!?;\n]/).at(-1) ?? "";
}

function followsPastTime(text: string, end: number): boolean {
  const tail = text.slice(end, end + 120).split(/[.!?;,\n]/, 1)[0] ?? "";
  const time = pastTime.exec(tail);
  if (!time) return false;
  // Keep time cues in an ensuing subordinate or coordinated clause separate.
  return !/\b(?:that|when|where|while|because|if|after|before|and|or|but|i|you|he|she|we|they)\b/i
    .test(tail.slice(0, time.index));
}

export function* findEnglishGrammar(
  text: string, protectedText: TextRange[], keyboardEdits: readonly TextRange[],
): Generator<GrammarDraft> {
  for (const phrase of text.matchAll(/(?<![\p{Script=Latin}\p{N}_'’])(?:[a-z]+(?:['’][a-z]+)*[ \t]+)*[a-z]+(?:['’][a-z]+)*(?![\p{Script=Latin}\p{N}_'’])/giu)) {
    const tokens = [...phrase[0].matchAll(/[a-z]+(?:['’][a-z]+)*/gi)];
    function correction(
      original: RegExpMatchArray, replacement: string, message: string,
      confidence: Suggestion["confidence"] = "high", evidence = original,
    ): GrammarDraft | undefined {
      if (word(original) === replacement.toLowerCase()) return;
      const start = phrase.index + (original.index ?? 0);
      const end = start + original[0].length;
      const context = { start: phrase.index + (evidence.index ?? 0), end };
      if (isProtected(context, protectedText) || keyboardEdits.some((edit) => overlaps(context, edit))) return;
      return { start, end, replacements: [matchCase(original[0], replacement)], message, confidence, category: "grammar" };
    }
    for (let i = 0; i < tokens.length - 1; i++) {
      const subjectToken = tokens[i]!;
      let subject = word(subjectToken);
      let next = i + 1;
      if (/^(?:the|this|that|these|those|my|our|your|their|his|her|its|each|every)$/.test(subject)) {
        const noun = subjectNouns.get(word(tokens[next]!));
        if (noun) {
          subject = noun;
          next++;
          // Treat determiner+noun as a provisional subject only near a clause boundary.
          const previous = tokens[i - 1];
          if (previous && !/^(?:and|but|then|because|when|if)$/.test(word(previous))) continue;
        } else if ((subject === "that" && i > 0)
          || !/^(?:this|that|these|those)$/.test(subject)
          || !/^(?:am|is|are|was|were)$/.test(word(tokens[next]!))) continue;
      } else if (!pronouns.test(subject) && !indefinite.test(subject)) continue;
      const previous = tokens[i - 1];
      if (previous && /^(?:and|or|nor)$/.test(word(previous))) continue;
      if (previous && /^(?:you|it)$/.test(word(subjectToken))
        && verbsByForm.get(word(previous))?.some((entry) => objectComplements.has(entry.base))) continue;
      while (tokens[next] && adverb.test(word(tokens[next]!))) next++;
      const verb = tokens[next];
      if (!verb) continue;
      const form = word(verb);
      const baseForm = form.replace(/n['’]t$/, "");
      const negative = baseForm !== form;
      const startsAt = phrase.index + (subjectToken.index ?? 0);
      const endsAt = phrase.index + (verb.index ?? 0) + verb[0].length;
      const preceding = lastClause(text, startsAt);
      const hypothetical = /\b(?:if|wish(?:es|ed)?|as (?:if|though)|suppose|were)\b/i.test(preceding);
      const subjunctive = /\b(?:suggest\w*|recommend\w*|insist\w*|request\w*|require\w*|demand\w*|essential|necessary|important)(?:[ \t]+that)?[ \t]+$/i.test(preceding);
      let suggestion: GrammarDraft | undefined;
      if (/^(?:am|is|are|was|were)$/.test(baseForm)) {
        if ((baseForm !== "were" || !hypothetical) && !subjunctive) {
          const past = /^(?:was|were)$/.test(baseForm);
          const timeMismatch = !past && (pastAtStart.test(preceding) || followsPastTime(text, endsAt));
          const expected = expectedBe(subject, past || timeMismatch);
          const replacement = negative ? expected === "am" ? "am not" : `${expected}n't` : expected;
          suggestion = timeMismatch
            ? correction(verb, replacement, "句中有明確的過去時間，可檢查是否應用 was／were。", "medium", subjectToken)
            : correction(verb, replacement, "be 動詞須配合主詞的人稱與單複數。", "high", subjectToken);
        }
      } else if (/^(?:have|has|do|does)$/.test(baseForm) && !subjunctive) {
        const expected = baseForm.startsWith("h") ? (singular.test(subject) ? "has" : "have")
          : (singular.test(subject) ? "does" : "do");
        suggestion = correction(verb, expected + (negative ? "n't" : ""), "現在式動詞須配合主詞的人稱與單複數。", "high", subjectToken);
      } else {
        const entries = verbsByForm.get(form) ?? [];
        const entry = entries.length === 1 ? entries[0] : undefined;
        if (!entry || subjunctive) continue;
        const following = tokens[next + 1];
        const followingWord = following ? word(following) : "";
        if ((entry.base === form || entry.third === form) && entry.past !== form && entry.participle !== form) {
          if (pastAtStart.test(preceding) || followsPastTime(text, endsAt)) {
            suggestion = correction(verb, entry.past, "句中有明確的過去時間，可檢查是否應使用過去式。", "medium", subjectToken);
          } else if (!/^(?:and|or|nor)$/.test(followingWord)) {
            const expected = singular.test(subject) ? entry.third : entry.base;
            suggestion = correction(verb, expected, "現在式動詞須配合主詞的人稱與單複數。", "high", subjectToken);
          }
        } else if (!preceding.trim() && pronouns.test(subject) && form === entry.ing && following) {
          suggestion = correction(verb, `${expectedBe(subject)} ${form}`, "若要表達正在進行，動詞 -ing 前需加 be。", "medium", subjectToken);
        } else if (entry.past === form && entry.base !== form && futureAtStart.test(preceding)) {
          suggestion = correction(verb, `will ${entry.base}`, "句首指向未來，可檢查是否應使用未來式。", "medium", subjectToken);
        }
      }
      if (suggestion) yield suggestion;
    }
    for (let i = 0; i < tokens.length - 1; i++) {
      const auxiliary = tokens[i]!;
      const form = word(auxiliary);
      if (i > 0 && /^(?:Will|May|Can)$/.test(auxiliary[0]) && !pronouns.test(word(tokens[i + 1]!))) continue;
      const baseForm = form === "can't" ? "can" : form === "won't" ? "will" : form.replace(/n't$/, "");
      const plain = plainAuxiliary.test(baseForm);
      const perfect = /^(?:have|has|had|(?:i|you|we|they)'ve|(?:he|she|it)'s)$/.test(baseForm);
      const progress = /^(?:am|is|are|was|were|i'm|(?:you|we|they)'re)$/.test(baseForm);
      if (!plain && !perfect && !progress) continue;
      let next = i + 1;
      // Questions invert the auxiliary and the subject pronoun.
      if (tokens[next] && pronouns.test(word(tokens[next]!))) next++;
      while (tokens[next] && adverb.test(word(tokens[next]!))) next++;
      const verb = tokens[next];
      if (!verb) continue;
      const verbForm = word(verb);
      const entries = verbsByForm.get(verbForm) ?? [];
      if (entries.length !== 1) continue;
      const entry = entries[0]!;
      let suggestion: GrammarDraft | undefined;
      if (plain && verbForm !== entry.base && !/^(?:let's|will)$/.test(word(tokens[i - 1] ?? auxiliary))) {
        // With do, an immediate noun object is often legitimate: do the work, did cleaning.
        const usesDo = /^(?:do|does|did)$/.test(baseForm);
        if (!usesDo || (verbForm !== entry.ing && (next > i + 1 || !/^(?:done|left|right)$/.test(verbForm)))) {
          suggestion = correction(verb, entry.base, "助動詞後使用動詞原形。", "high", auxiliary);
        }
      } else if (perfect && verbForm !== entry.participle && !participleAlternatives.has(verbForm)) {
        const contractedIs = /'s$/.test(baseForm);
        const nextWord = tokens[next + 1] ? word(tokens[next + 1]!) : "";
        if ((verbForm === entry.past && verbForm !== entry.base)
          || (!contractedIs && perfectBase.test(verbForm) && (nextWord || next > i + 1))) {
          suggestion = correction(verb, entry.participle, "完成式 have／has／had 後接過去分詞。", "high", auxiliary);
        }
      } else if (progress && continuousBase.test(verbForm) && tokens[next + 1]) {
        suggestion = correction(verb, entry.ing, "進行式使用 be 動詞加上 -ing。", "high", auxiliary);
      }
      if (suggestion) yield suggestion;
    }
  }

  for (const match of text.matchAll(/\b(?:should|could|would|might|must)[ \t]+(of)[ \t]+([a-z]+)\b/dgi)) {
    const following = match[2]?.toLowerCase() ?? "";
    if (!verbsByForm.get(following)?.some((verb) => verb.past === following || verb.participle === following)) continue;
    const context = { start: match.index, end: match.index + match[0].length };
    if (!isProtected(context, protectedText)
      && !keyboardEdits.some((edit) => overlaps(edit, context))) {
      const [start, end] = match.indices![1]!;
      yield {
        start, end, replacements: [matchCase(match[1]!, "have")],
        category: "grammar", confidence: "high", message: "助動詞後的完成式用 have（或縮寫 ’ve）。",
      };
    }
  }
}
