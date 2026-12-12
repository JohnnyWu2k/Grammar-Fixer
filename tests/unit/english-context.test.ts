import { expect, test } from "bun:test";
import { analyze } from "../../src/core/analyze";
import { readEnglishModel } from "../../src/core/english-context";

const bytes = await Bun.file(new URL("../../src/data/english-context.bin", import.meta.url)).arrayBuffer();
const model = readEnglishModel(bytes);
const options = { mode: "english", spacing: false } as const;

test("the shared model improves spelling rank and suggests a missing past participle", () => {
  const text = "The course is primariy for new students. The company had open a branch in London.";
  expect(analyze(text, options).suggestions).toMatchObject([{ original: "primariy", replacements: ["primary", "primarily"] }]);
  expect(analyze(text, options, undefined, undefined, model).suggestions).toMatchObject([
    { original: "primariy", replacements: ["primarily", "primary"], reviewOnly: true },
    { original: "open", replacements: ["opened"], category: "grammar", confidence: "medium", reviewOnly: true },
  ]);
});

test("learned English respects protected text, possessive have, and explicit language mode", () => {
  for (const text of [
    "`The company had open a branch in London.`", "They have work to do before sunset.",
    "The company had opened a branch in London.",
    "If I were lucky, I would be done before noon.",
    "The children hope to be invited to the event.",
  ]) expect(analyze(text, options, undefined, undefined, model).suggestions).toEqual([]);
  expect(analyze("The company had open a branch in London.", { mode: "zhuyin", spacing: false },
    undefined, undefined, model).suggestions.filter(item => item.category === "grammar")).toEqual([]);
  expect(() => readEnglishModel(bytes.slice(0, bytes.byteLength - 1))).toThrow("Invalid English model length");
});

test("English verb trees use the exported feature layout and valid child indices", async () => {
  const { default: data } = await import("../../src/data/english-verb-trees.json");
  let width = 0;
  const probe = readEnglishModel(bytes, {
    contextMargin: 0, cueMargin: 0, runnerUpMargin: 0, useTrees: true,
    collect(_range, _word, features) { width = features.length; },
  });
  Array.from(probe.verbChanges("The company had open a branch in London.", []));
  expect(width).toBe(66);
  expect(data.trees.length).toBeGreaterThan(0);
  for (const tree of data.trees) {
    expect(tree.every((node, i) => node.every(Number.isFinite) && (node.length === 1
      || (node.length === 4 && Number.isInteger(node[0]) && node[0]! >= 0 && node[0]! < width
        && node.slice(2).every(child => Number.isInteger(child) && child > i && child < tree.length))))).toBe(true);
  }
});
