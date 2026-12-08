import { expect, test } from "bun:test";
import { analyze } from "../../src/core/analyze";
const options = { mode: "auto", spacing: false, homophoneModel: true } as const;
test("local classifier respects opt-in, protected text and individual review", () => {
  const text = "🚲明天在討論吧。";
  expect(analyze(text).suggestions).toEqual([]);
  expect(analyze(text, options).suggestions).toMatchObject([
    { start: 4, original: "在", replacements: ["再"], reviewOnly: true },
  ]);
  for (const input of ["明天再討論吧。", "在？", "`明天在討論吧。`"])
    expect(analyze(input, options).suggestions).toEqual([]);
});
test("啟事 suggestions require notice context", () => {
  expect(analyze("失物招領啟示").suggestions[0]?.replacements).toEqual(["失物招領啟事"]);
  expect(analyze("失物招領啟事帶給我的啟示").suggestions).toEqual([]);
});
