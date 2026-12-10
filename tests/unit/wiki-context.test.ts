import { expect, test } from "bun:test";
import { analyze } from "../../src/core/analyze";
import { readWikiModel } from "../../src/core/wiki-context";

const bytes = await Bun.file(new URL("../../src/data/wiki-context.bin", import.meta.url)).arrayBuffer();
const model = readWikiModel(bytes);
const options = { mode: "auto", spacing: false, homophoneModel: true } as const;

test("the trained model can propose a same-tone character absent from the phrase rules", () => {
  const text = "🚲所有紀錄都畢須存放在圖書館內。";
  expect(analyze(text).suggestions).toEqual([]);
  expect(model.homophones.get("畢")).toContain("必");
  expect(analyze(text, options, { homophones: model.suggest }).suggestions).toEqual([
    { id: "chinese:7:8", start: 7, end: 8, original: "畢", replacements: ["必"],
      confidence: "medium", reviewOnly: true, category: "chinese",
      message: "本機模型依同音與上下文建議用字，請確認原意。" },
  ]);
  for (const input of ["所有紀錄都必須存放在圖書館內。", "`所有紀錄都畢須存放在圖書館內。`"])
    expect(analyze(input, options, { homophones: model.suggest }).suggestions).toEqual([]);
});

test("rejects a truncated model before looking up weights", () => {
  expect(() => readWikiModel(bytes.slice(0, bytes.byteLength - 1))).toThrow("Invalid context model length");
});
