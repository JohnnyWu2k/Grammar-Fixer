import { analyze } from "../../src/core/analyze";
import { applyEdits } from "../../src/core/edits";
import { readWikiModel } from "../../src/core/wiki-context";

const root = new URL("../", import.meta.url);
const assets = new URL("../../src/data/", import.meta.url);
const model = readWikiModel(await Bun.file(new URL("wiki-context.bin", assets)).arrayBuffer());
const base = { mode: "auto", spacing: false } as const;
const variants = {
  rules: (text: string) => analyze(text, base),
  v2: (text: string) => analyze(text, { ...base, homophoneModel: true }),
  wiki: (text: string) => analyze(text, { ...base, homophoneModel: true }, model.suggest),
};

function evaluate(rows: Array<readonly [string, string]>, name: string) {
  for (const [version, run] of Object.entries(variants)) {
    let hits = 0;
    let errors = 0;
    let falseClean = 0;
    let clean = 0;
    let extra = 0;
    for (const [text, target] of rows) {
      const edits = run(text).suggestions;
      if (text === target) {
        clean++;
        if (edits.length) falseClean++;
      } else {
        errors++;
        const outcomes = edits.map(edit => applyEdits(text, [{ ...edit, replacement: edit.replacements[0]! }]));
        if (outcomes.includes(target)) hits++;
        extra += outcomes.filter(outcome => outcome !== target).length;
      }
    }
    console.log(JSON.stringify({ name, version, hits, errors, falseClean, clean, extra }));
  }
}

let state = 93745;
function randomIndex(length: number) {
  state = (Math.imul(1664525, state) + 1013904223) >>> 0;
  return Math.floor(length * (state / 2 ** 32));
}

const split = process.argv[2] ?? "test";
if (split !== "test" && split !== "dev") throw Error("Use dev or test");
const compressed = await Bun.file(new URL(".corpus/sentences.tsv.gz", root)).bytes();
const rows: Array<readonly [string, string]> = [];
for (const row of new TextDecoder().decode(Bun.gunzipSync(compressed)).split("\n")) {
  if (!row.startsWith(split + "\t")) continue;
  const [, , sentence] = row.split("\t");
  if (sentence === undefined) continue;
  const positions = sentence.split("").flatMap((character, i) => {
    const group = model.homophones.get(character);
    return i > 0 && i + 1 < sentence.length && group
      && /[一-鿿]{3}/.test(sentence.slice(i - 1, i + 2)) ? [{ character, i, group }] : [];
  });
  rows.push([sentence, sentence]);
  if (!positions.length) continue;
  const { character, i, group } = positions[randomIndex(positions.length)]!;
  // Draw equally among up to 6 frequent same-tone alternatives for a reproducible simulated error.
  const choices = [...group.slice(0, 7)].filter(candidate => candidate !== character).slice(0, 6);
  const typo = choices[randomIndex(choices.length)]!;
  rows.push([sentence.slice(0, i) + typo + sentence.slice(i + 1), sentence]);
}
evaluate(rows, split);
if (split === "test") {
  const held = await Bun.file(new URL("holdout.tsv", root)).text();
  evaluate(held.trim().split("\n").map(row => {
    const [text, target] = row.split("\t") as [string, string?];
    return [text, target ?? text];
  }), "handwritten");
}
