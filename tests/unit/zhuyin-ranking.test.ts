import { expect, test } from "bun:test";
import { analyze } from "../../src/core/analyze";
import { withZhuyinFourgrams } from "../../src/core/zhuyin-ranking";
import { readWikiModel } from "../../src/core/wiki-context";
import { decodeRankedZhuyin, installZhuyinDictionary } from "../../src/core/zhuyin";

const assets = new URL("../../src/data/", import.meta.url);
const wiki = readWikiModel(await Bun.file(new URL("wiki-context.bin", assets)).arrayBuffer());
const fourgrams = await Bun.file(new URL("zhuyin-fourgrams.bin", assets)).arrayBuffer();
const model = withZhuyinFourgrams(wiki, fourgrams);
installZhuyinDictionary(await Bun.file(new URL("mcbopomofo.generated.txt", assets)).text());
const options = { mode: "auto", spacing: false, zhuyinModel: true } as const;

test("loads the quantized four-character counts and rejects a truncated asset", () => {
  const codes = [..."中華人民"].map(character => character.charCodeAt(0)) as [number, number, number, number];
  expect(model.fourgram?.(...codes)).toBeGreaterThan(0);
  expect(() => withZhuyinFourgrams(wiki, fourgrams.slice(0, -1))).toThrow();
});

test("recognizes a full tone-marked keyboard span using nearby Han and trained scores", () => {
  const text = "🚲安裝y94 e9 ru上。";
  const legacy = analyze(text, options).suggestions.find(item => item.category === "zhuyin");
  expect(legacy?.original).toBe("y94 e9");
  const recovered = analyze(text, options, { zhuyin: model }).suggestions.find(item => item.category === "zhuyin");
  expect(recovered).toMatchObject({ start: 4, end: 13, original: "y94 e9 ru", reviewOnly: true });
  expect(recovered?.replacements[0]).toBe("在該機");
});

test("trained ranking keeps explicit tones and excludes protected or English input", () => {
  expect(decodeRankedZhuyin("su4cl3", { before: "", after: "" }, model).map(item => item.text))
    .not.toContain("你好");
  for (const input of [
    "安裝`y94 e9 ru`上。",
    "設定backlight驅動程式。",
    "我在nginx配置首頁。",
    "新增r4d2和k3p9型號的電路板。",
    "這批是M4 Pro，外箱的編號是XR-2026。",
    "填寫ID 503和序號u2a7，下一步請繼續。",
    "The address is https://example.com/su3cl3.",
  ]) expect(analyze(input, options, { zhuyin: model }).suggestions.map(item => item.category)).not.toContain("zhuyin");
  expect(analyze("su3cl3", { mode: "english", spacing: false, zhuyinModel: true }, { zhuyin: model })
    .suggestions.map(item => item.category)).not.toContain("zhuyin");
});
