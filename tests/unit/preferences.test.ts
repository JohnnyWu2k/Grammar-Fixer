import { expect, test } from "bun:test";
import { analyze } from "../../src/core/analyze";
import { candidateReading, rankCandidates, readSettings } from "../../src/ui/preferences";

test("keyboard keys and written Zhuyin share the same candidate preference", () => {
  for (const text of ["1l4fu04", "ㄅㄠˋ ㄑㄧㄢˋ", "ㄅㄠˋㄑㄧㄢˋ"]) {
    const suggestion = analyze(text, { mode: "zhuyin", spacing: false }).suggestions[0]!;
    expect(candidateReading(suggestion, "抱歉")).toBe("ㄅㄠˋ ㄑㄧㄢˋ");
  }
});

test("a saved candidate moves to the front only when present, without changing the default order", () => {
  const [suggestion] = analyze("ㄕˋ", { mode: "zhuyin", spacing: false }).suggestions;
  const replacements = suggestion!.replacements;
  const word = replacements[1]!;
  const reading = candidateReading(suggestion!, word)!;
  expect(reading).toBe("ㄕˋ");
  expect(rankCandidates(suggestion!, new Map([[reading, word]])).replacements)
    .toEqual([word, replacements[0]!, ...replacements.slice(2)]);
  expect(rankCandidates(suggestion!, new Map([[reading, "鰘"]]))).toBe(suggestion!);
  expect(rankCandidates(suggestion!, new Map()).replacements).toBe(replacements);
  expect(suggestion!.replacements[0]).not.toBe(word);
});

test("settings restore only supported values", () => {
  expect(readSettings({ mode: "mixed", spacing: "true", text: "draft" })).toEqual({});
  expect(readSettings({ mode: "zhuyin", spacing: false, text: "draft" }))
    .toEqual({ mode: "zhuyin", spacing: false });
});
