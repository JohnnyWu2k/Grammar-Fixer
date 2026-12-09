import { expect, test } from "bun:test";
import { analyze } from "../../src/core/analyze";
import { readWikiModel } from "../../src/core/wiki-context";
import { decodeRankedZhuyin, installZhuyinDictionary } from "../../src/core/zhuyin";

const assets = new URL("../../src/data/", import.meta.url);
const model = readWikiModel(await Bun.file(new URL("wiki-context.bin", assets)).arrayBuffer());
installZhuyinDictionary(await Bun.file(new URL("mcbopomofo.generated.txt", assets)).text());
const options = { mode: "auto", spacing: false } as const;

test("recognizes a full tone-marked keyboard span using nearby Han and trained scores", () => {
  const text = "🚲安裝y94 e9 ru上。";
  const legacy = analyze(text, options).suggestions.find(item => item.category === "zhuyin");
  expect(legacy?.original).toBe("y94 e9");
  const recovered = analyze(text, options, undefined, model).suggestions.find(item => item.category === "zhuyin");
  expect(recovered).toMatchObject({ start: 4, end: 13, original: "y94 e9 ru", reviewOnly: true });
  expect(recovered?.replacements[0]).toBe("在該機");
});

test("trained ranking keeps explicit tones and excludes protected or English input", () => {
  expect(decodeRankedZhuyin("su4cl3", { before: "", after: "" }, model).map(item => item.text))
    .not.toContain("你好");
  for (const input of [
    "安裝`y94 e9 ru`上。",
    "這批是M4 Pro，外箱的編號是XR-2026。",
    "填寫ID 503和序號u2a7，下一步請繼續。",
    "The address is https://example.com/su3cl3.",
  ]) expect(analyze(input, options, undefined, model).suggestions.map(item => item.category)).not.toContain("zhuyin");
  expect(analyze("su3cl3", { mode: "english", spacing: false }, undefined, model)
    .suggestions.map(item => item.category)).not.toContain("zhuyin");
});
