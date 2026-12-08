import { expect, test } from "bun:test";
import { analyze } from "../../src/core/analyze";
const options = { mode: "auto", spacing: false, homophoneModel: true } as const;
test("local classifier respects opt-in, protected text and individual review", () => {
  const text = "🚲我站再樓梯上。";
  expect(analyze(text).suggestions).toEqual([]);
  expect(analyze(text, options).suggestions).toMatchObject([
    { start: 4, original: "再", replacements: ["在"], reviewOnly: true },
  ]);
  for (const input of ["我站在樓梯上。", "在？", "`我站再樓梯上。`"])
    expect(analyze(input, options).suggestions).toEqual([]);
});
test("啟事 suggestions require notice context", () => {
  expect(analyze("失物招領啟示").suggestions[0]?.replacements).toEqual(["失物招領啟事"]);
  expect(analyze("失物招領啟事帶給我的啟示").suggestions).toEqual([]);
});
test("abstains on time words without sufficient repeat-action evidence", () => {
  expect(analyze("明天在討論區公告。", options).suggestions).toEqual([]);
  expect(analyze("校長下次在討論吧。", options).suggestions).toMatchObject([
    { replacements: ["再"], reviewOnly: true },
  ]);
});
