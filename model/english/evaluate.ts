import { analyze } from "../../src/core/analyze";
import { applyEdits } from "../../src/core/edits";
import { readEnglishModel } from "../../src/core/english-context";

const model = readEnglishModel(await Bun.file(new URL("../../src/data/english-context.bin", import.meta.url)).arrayBuffer());
const evaluate = (text: string, learned: boolean) => analyze(text, { mode: "english", spacing: false },
  undefined, undefined, learned ? model : undefined).suggestions;
const split = process.argv[2] ?? "test";
if (!["test", "dev", "handwritten"].includes(split)) throw Error("Use dev, test, or handwritten");
const file = split === "handwritten" ? new URL("handwritten.jsonl", import.meta.url)
  : new URL(`../.corpus/english/cases-${split}.jsonl`, import.meta.url);
const rows = (await Bun.file(file).text()).trim().split("\n").map(row => JSON.parse(row) as
  [kind: string, input: string, expected: string, source?: string]);

function meter() {
  return { total: 0, exactFirst: 0, exactAny: 0, clean: 0, untouched: 0, suggestionsOnClean: 0 };
}

for (const learned of [false, true]) {
  const byKind: Record<string, ReturnType<typeof meter>> = {};
  const falseAlarms: string[] = [];
  const detail: Array<[string, string | undefined, boolean]> = [];
  for (const [kind, input, expected] of rows) {
    const result = byKind[kind] ??= meter();
    if (input !== expected) {
      result.total++;
      const edits = evaluate(input, learned).filter(item => item.category === (kind === "spelling" ? "spelling" : "grammar"));
      const matches = (edit: typeof edits[number], replacement: string) =>
        applyEdits(input, [{ ...edit, replacement }]) === expected;
      const exactFirst = edits.some(edit => matches(edit, edit.replacements[0]!));
      if (exactFirst) result.exactFirst++;
      if (edits.some(edit => edit.replacements.some(replacement => matches(edit, replacement)))) result.exactAny++;
      if (split === "handwritten") detail.push([input, edits[0]?.replacements[0], exactFirst]);
    }
    const clean = evaluate(expected, learned);
    result.clean++;
    if (!clean.length) result.untouched++;
    else if (split === "handwritten") falseAlarms.push(expected);
    result.suggestionsOnClean += clean.length;
  }
  console.log(JSON.stringify({ split, learned, byKind, ...(split === "handwritten" ? { detail, falseAlarms } : {}) }));
}
