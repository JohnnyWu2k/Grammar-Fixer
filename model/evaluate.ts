// Score final analyzer suggestions, including multi-character baseline replacements.
import { analyze } from "../src/core/analyze";
const lines = async (name: string) =>
  (await Bun.file(new URL(name, import.meta.url)).text()).trim().split("\n");
const pairs = (await lines("test.txt")).map(row => {
  const [, left, label, right] = /^(.*)\[([再在])\](.*)$/.exec(row)!;
  return { correct: left! + label + right, wrong: left! + (label === "再" ? "在" : "再") + right };
});
const controls = [...pairs.map(pair => pair.correct), ...await lines("controls.txt")];
for (const homophoneModel of [false, true]) {
  const edits = (text: string) => analyze(text, { mode: "auto", spacing: false, homophoneModel })
    .suggestions.filter(s => s.category === "chinese");
  const hits = pairs.filter(({ correct, wrong }) => edits(wrong).some(s =>
    wrong.slice(0, s.start) + s.replacements[0] + wrong.slice(s.end) === correct)).length;
  const falseAlarms = controls.filter(text => edits(text).length);
  console.log({ homophoneModel, hits, errors: pairs.length, falseAlarms, clean: controls.length });
}
