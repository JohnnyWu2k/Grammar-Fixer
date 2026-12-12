import { analyze } from "../../src/core/analyze";
import { applyEdits } from "../../src/core/edits";
import { readWikiModel } from "../../src/core/wiki-context";

import { benchmark, handwritten } from "./benchmark";

const assets = new URL("../../src/data/", import.meta.url);
const weights = await Bun.file(new URL("wiki-context.bin", assets)).arrayBuffer();
const previous = readWikiModel(weights, { legacy: true });
const model = readWikiModel(weights);
const base = { mode: "auto", spacing: false } as const;
const variants = {
  rules: (text: string) => analyze(text, base),
  v2: (text: string) => analyze(text, { ...base, homophoneModel: true }),
  wiki: (text: string) => analyze(text, { ...base, homophoneModel: true }, previous.suggest),
  trained: (text: string) => analyze(text, { ...base, homophoneModel: true }, model.suggest),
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
    console.log(JSON.stringify({ name, version, hits, errors, misses: errors - hits, falseClean, clean, extra }));
  }
}

const split = process.argv[2] ?? "test";
if (split !== "test" && split !== "dev") throw Error("Use dev or test");
const frozenPath = split === "test" ? process.env.GRAMMEND_FROZEN_HAN_PAIRS : undefined;
const frozen = frozenPath ? await Bun.file(frozenPath).text() : undefined;
const benchmarkDigests = [
  "7eca9db6e290ae7d92dabc472bf8601e2090d9ddb44bd77b10b857b7feea294c", // National exams
  "3bc8c5b7bd98a6f7aa41f5aaa3a9e38d8698f664b85cb88e557b75d16c195259", // Constitutional Court
  "b6ff3d87e18e9ebfa4b08d5f442331e482fb88efcff6a7cec6f8bc2433bd9a13", // 115 exam prompts
  "1e3455fc7ae05cc98d46f18a5789270eec9c4529e3be5d97eab48a27432bf953",
  "d9ef5a0ee77bf03f36e21c04a85763d80bdf60f62c6bb2dca3f6db2812577eef",
  "5b5ece99de3285d79e45e121a039e8a7fa26d913d6609b10a775b646fe01053e",
];
if (frozen !== undefined && !benchmarkDigests.includes(Bun.CryptoHasher.hash("sha256", frozen, "hex"))) {
  throw Error("Unrecognized Mandarin benchmark pairs");
}
const rows = frozen !== undefined ? JSON.parse(frozen) : await benchmark(split, previous.homophones);
evaluate(rows, split);
if (split === "test") {
  const fixed = await handwritten();
  evaluate(fixed, "handwritten");
  evaluate(fixed.filter(([text]) => /[一-鿿]/.test(text) && !/[a-z]{2}/i.test(text)), "handwritten-han-only");
}
