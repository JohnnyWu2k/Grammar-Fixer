import { expect, test } from "bun:test";
import { manualFeedback, geminiPreferences, makeCorrection, manualCorrection, withCorrectionMemory } from "../../src/core/correction-memory";

test("a manual replacement learns only the changed word and limited context", () => {
  const record = manualCorrection("Please use effect today.", "Please use affect today.");
  expect(record).toEqual({ before: "effect", after: "affect", left: "use ", right: " today", source: "manual" });
  expect(withCorrectionMemory("Please use effect today.", [], [record!])[0]).toMatchObject({
    original: "effect", replacements: ["affect"], confidence: "medium",
  });
  expect(withCorrectionMemory("Please use effect tomorrow.", [], [record!])).toEqual([]);
  expect(withCorrectionMemory("Please use effects today.", [], [record!])).toEqual([]);
  expect(manualCorrection("Please", "Please type today.")).toBeUndefined();
});

test("clear spelling drops context and the recorder skips protected text and long replacements", () => {
  expect(makeCorrection("type teh word", { start: 5, end: 8, original: "teh", replacement: "the" }, "rule", true))
    .toEqual({ before: "teh", after: "the", left: "", right: "", source: "rule" });
  expect(manualCorrection("please email foo@example.com", "please email bar@example.com")).toBeUndefined();
  expect(manualCorrection("請先看看", "word ".repeat(35))).toBeUndefined();
});

test("conflicting and reverted choices require review, including during Gemini review", () => {
  const text = "Please use effect today.";
  const record = manualCorrection(text, "Please use affect today.")!;
  const reverted = manualFeedback("Please use affect today.", text, [record])!;
  expect(reverted).toEqual({ ...record, source: "reverted" });
  const candidate = withCorrectionMemory(text, [], [record])[0]!;
  expect(withCorrectionMemory(text, [], [record, { ...record, after: "impact" }])[0]).toMatchObject({
    replacements: ["affect", "impact"], reviewOnly: true,
  });
  expect(withCorrectionMemory(text, [], [reverted, record])).toEqual([]);
  expect(withCorrectionMemory(text, [candidate], [reverted, record], false)[0]?.reviewOnly).toBe(true);
  expect(withCorrectionMemory(text, [], [record, reverted])[0]?.reviewOnly).toBeUndefined();
  expect(withCorrectionMemory('「' + text + '」', [], [record])[0]?.reviewOnly).toBe(true);
  expect(geminiPreferences(text, [reverted, record]).map(h => h.decision)).toEqual(["reverted"]);
  expect(geminiPreferences("A different draft.", [record])).toEqual([]);
});
