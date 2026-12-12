import { analyze } from "../../src/core/analyze";
import { applyEdits } from "../../src/core/edits";
import { readEnglishModel } from "../../src/core/english-context";

const split = process.argv[2] ?? "test";
if (!["test", "dev", "handwritten"].includes(split)) throw Error("Use dev, test, or handwritten");
const multisource = split === "test" ? process.env.GRAMMEND_MULTISOURCE_ENGLISH_CASES : undefined;
const extraDev = split === "dev" && process.env.GRAMMEND_TAIWAN === "1" ? new URL("../.corpus/taiwan/en/cases-dev.jsonl", import.meta.url) : undefined;
const file = extraDev ?? multisource ?? (split === "handwritten" ? new URL("handwritten.jsonl", import.meta.url)
  : new URL(`../.corpus/english/cases-${split}.jsonl`, import.meta.url));
const data = await Bun.file(file).text();
if (split === "test") {
  const frozen = await Bun.file(new URL("test-cases-report.json", import.meta.url)).json();
  const expectedHashes = multisource ? [
    "ae3c7adb1f0e34abd1927958807c9e6537369f2d79c6e4943f7ce6d249ad5437", // 115 exam prompts
    "e409301fca914c09b0e30fe2ff61810e57498435be9c4f564394c6efb2afb22b", // 2026 England KS1 and KS2
    "dfa8244fcbf1a0ef70dd46f56d9125775eaa22ec82d74e35572256aae502281e",
    "0757f901239558519081e3acd06ac6685ff62dea97386006261c19c5e6b1e1b2",
  ] : [frozen.sha256];
  if (!expectedHashes.includes(Bun.CryptoHasher.hash("sha256", data, "hex"))) throw Error("Frozen test hash mismatch");
}
const rows = data.trim().split("\n").map(row => JSON.parse(row) as
  [kind: string, input: string, expected: string, source?: string]);

const tuning = process.env.ENGLISH_DEV_POLICY;
if (tuning && split !== "dev") throw Error("Policy override is for development only");
const model = readEnglishModel(await Bun.file(new URL("../../src/data/english-context.bin", import.meta.url)).arrayBuffer(),
  tuning ? JSON.parse(tuning) : undefined);
const previousPath = process.env.ENGLISH_PREVIOUS_MODEL;
const previous = previousPath ? readEnglishModel(await Bun.file(previousPath).arrayBuffer()) : undefined;
const variants = process.env.ENGLISH_LEARNED_ONLY ? [["current", model]] as const
  : [["rules", undefined], ...(previous ? [["previous", previous] as const] : []), ["current", model] as const] as const;

function meter() {
  return { total: 0, exactFirst: 0, exactAny: 0, misses: 0, wrongEdits: 0, rowsWithWrongEdits: 0,
    clean: 0, untouched: 0, flaggedClean: 0, suggestionsOnClean: 0 };
}

for (const [variant, activeModel] of variants) {
  const evaluate = (text: string) => analyze(text, { mode: "english", spacing: false },
    undefined, undefined, activeModel).suggestions;
  const byKind: Record<string, ReturnType<typeof meter>> = {};
  const falseAlarms: string[] = [];
  const detail: Array<[string, string | undefined, boolean]> = [];
  for (const [kind, input, expected] of rows) {
    const result = byKind[kind] ??= meter();
    if (input !== expected) {
      result.total++;
      const edits = evaluate(input);
      const category = kind === "spelling" ? "spelling" : "grammar";
      const matches = (edit: typeof edits[number], replacement: string) =>
        applyEdits(input, [{ ...edit, replacement }]) === expected;
      const exactFirst = edits.some(edit => edit.category === category && matches(edit, edit.replacements[0]!));
      if (exactFirst) result.exactFirst++;
      else result.misses++;
      if (edits.some(edit => edit.category === category && edit.replacements.some(replacement => matches(edit, replacement)))) {
        result.exactAny++;
      }
      const wrong = edits.filter(edit => !matches(edit, edit.replacements[0]!)).length;
      result.wrongEdits += wrong;
      if (wrong) result.rowsWithWrongEdits++;
      if (split === "handwritten") detail.push([input, edits.find(edit => edit.category === category)?.replacements[0], exactFirst]);
    }
    const clean = evaluate(expected);
    result.clean++;
    if (!clean.length) result.untouched++;
    else {
      result.flaggedClean++;
      if (split === "handwritten") falseAlarms.push(expected);
    }
    result.suggestionsOnClean += clean.length;
  }
  const combined = meter();
  for (const result of Object.values(byKind)) {
    for (const key of Object.keys(combined) as (keyof typeof combined)[]) combined[key] += result[key];
  }
  console.log(JSON.stringify({ split, variant, byKind, combined,
    ...(split === "handwritten" ? { detail, falseAlarms } : {}) }));
}
