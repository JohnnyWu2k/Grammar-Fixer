import {reviewScore} from "../../src/core/review-confidence";
// Tune review thresholds on the established dev split only.
import { analyze } from "../../src/core/analyze";
import { applyEdits } from "../../src/core/edits";
import { isProtected, overlaps, protectedRanges } from "../../src/core/protected";
import { readWikiModel } from "../../src/core/wiki-context";
import { benchmark } from "../wiki/benchmark";

const asset = new URL("../../src/data/wiki-context.bin", import.meta.url);
const model = readWikiModel(await Bun.file(asset).arrayBuffer());
const news = process.argv.includes("--news");
const rows = await benchmark("dev", model.homophones, news ? new URL("../.corpus/recall/sentences.tsv.gz",import.meta.url) : undefined);
const options = { mode: "auto", spacing: false } as const;
const thresholds = Array.from({length:181}, (_,i) => (i-90)/10);
const results = thresholds.map(threshold => ({
  threshold, clean: 0, extra: 0, hits: 0,
}));
for (const [text, expected] of rows) {
  const rules = analyze(text, options).suggestions;
  const protectedText = protectedRanges(text);
  const candidates = Array.from(model.rankHomophones(text), c => ({
    ...c, confidence: reviewScore(text,c,model), end: c.start + 1, original: text.slice(c.start, c.start + 1),
  })).filter(c => !isProtected(c, protectedText) && !rules.some(rule => overlaps(c, rule)));
  if (text === expected) {
    for (const result of results) {
      if (rules.length > 0 || candidates.some(c => c.confidence >= result.threshold)) {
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
        if (prediction.confidence < result.threshold) continue;
        if (prediction.correct) hit = true;
        else result.extra++;
      }
      if (hit) result.hits++;
    }
  }
}

const clean = rows.filter(([a,b])=>a===b).length;
const errors = rows.length - clean;
console.log(JSON.stringify({clean, errors, results}));
