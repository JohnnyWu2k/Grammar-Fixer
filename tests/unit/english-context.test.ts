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
