// Tune review thresholds on the established dev split only.
import { analyze } from "../../src/core/analyze";
import { applyEdits } from "../../src/core/edits";
import { isProtected, overlaps, protectedRanges } from "../../src/core/protected";
import { readWikiModel } from "../../src/core/wiki-context";
import { benchmark } from "./benchmark";

const asset = new URL("../../src/data/wiki-context.bin", import.meta.url);
const policy = new URL("../../src/data/wiki-homophone-ranker.json", import.meta.url);
const model = readWikiModel(await Bun.file(asset).arrayBuffer());
const rows = await benchmark("dev", model.homophones);
const options = { mode: "auto", spacing: false } as const;
const exams = process.env.GRAMMEND_PUBLIC === "1" || process.env.GRAMMEND_LEGAL === "1" || process.env.GRAMMEND_EXAMS === "1";
const margins = exams ? Array.from({ length: 17 }, (_, i) => i / 2) : [0, 0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 2.5, 3];
const thresholds = exams ? Array.from({ length: 101 }, (_, i) => (300 + 2 * i) / 100) : Array.from({ length: 66 }, (_, i) => -1 + i / 5);
const cleanBudget = 50;
const extraBudget = 100;
const results = margins.flatMap(minimumMargin => thresholds.map(minimumScore => ({
  minimumMargin, minimumScore, clean: 0, extra: 0, hits: 0,
})));
for (const [text, expected] of rows) {
  const rules = analyze(text, options).suggestions;
  const protectedText = protectedRanges(text);
  const candidates = Array.from(model.rankHomophones(text), c => ({
    ...c, end: c.start + 1, original: text.slice(c.start, c.start + 1),
  })).filter(c => !isProtected(c, protectedText) && !rules.some(rule => overlaps(c, rule)));
  if (text === expected) {
    for (const result of results) {
      if (rules.length > 0 || candidates.some(c => c.score >= result.minimumScore && c.margin >= result.minimumMargin)) {
        result.clean++;
      }
    }
  } else {
    const ruleHits = rules.map(edit => applyEdits(text, [{ ...edit, replacement: edit.replacements[0]! }]))
      .filter(outcome => outcome === expected).length;
    const predictions = candidates.map(c => ({
      ...c, correct: text.slice(0, c.start) + c.replacement + text.slice(c.end) === expected,
    }));
    for (const result of results) {
      let hit = ruleHits > 0;
      result.extra += rules.length - ruleHits;
      for (const prediction of predictions) {
        if (prediction.score < result.minimumScore || prediction.margin < result.minimumMargin) continue;
        if (prediction.correct) hit = true;
        else result.extra++;
      }
      if (hit) result.hits++;
    }
  }
}
const selected = results.filter(result => result.clean <= cleanBudget && result.extra <= extraBudget)
  .sort((a, b) => b.hits - a.hits || a.clean - b.clean || a.extra - b.extra)[0];
if (!selected) throw Error("No operating point satisfies the development review budgets");
const previous = JSON.parse(await Bun.file(policy).text());
await Bun.write(policy, JSON.stringify({
  ...previous, minimumScore: selected.minimumScore, minimumMargin: selected.minimumMargin,
}) + "\n");
console.log(JSON.stringify({ split: "dev", cleanBudget, extraBudget, selected }, null, 2));
