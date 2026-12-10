// The UI templates have known intended words. Check whole corrected drafts,
// selecting the intended candidate when phonetic input has multiple readings.
import { analyze } from "../src/core/analyze";
import { applyEdits } from "../src/core/edits";
import { readEnglishModel } from "../src/core/english-context";
import { readWikiModel } from "../src/core/wiki-context";
import { withZhuyinFourgrams } from "../src/core/zhuyin-ranking";
import { installZhuyinDictionary } from "../src/core/zhuyin";
import { toKeys } from "../src/core/zhuyin-keys";
import { MISSPELLINGS } from "../src/data/english";
import { ZHUYIN_LEXICON } from "../src/data/zhuyin";
import { createExampleGenerator } from "../src/ui/examples";

await Bun.file(new URL("../src/data/mcbopomofo.generated.txt", import.meta.url)).text().then(installZhuyinDictionary);
const model = readWikiModel(await Bun.file(new URL("../src/data/wiki-context.bin", import.meta.url)).arrayBuffer());
const keyboardModel = withZhuyinFourgrams(model,
  await Bun.file(new URL("../src/data/zhuyin-fourgrams.bin", import.meta.url)).arrayBuffer());
const englishModel = readEnglishModel(await Bun.file(new URL("../src/data/english-context.bin", import.meta.url)).arrayBuffer());
const sceneWords = new Set("你好 大家好 您好 今天天氣很好 幸會 好久不見 抱歉 對不起 不好意思 我遲到了 我快到了 等我一下 謝謝你 太好了 收到了 辛苦你了 沒問題 真的很棒 謝謝".split(" "));
const readings = new Map<string,string>();
for (const row of ZHUYIN_LEXICON.trim().split("\n")) {
  const [word, pronunciation] = row.split("|");
  if (sceneWords.has(word!)) readings.set(toKeys(pronunciation!), word!);
}
// Some examples use a spoken tone variant not present as a whole entry in the curated list.
for (const [reading, word] of [
  ["ㄉㄥˇ ㄨㄛˇ ㄧˊ ㄒㄧㄚˋ", "等我一下"], ["ㄏㄠˇ ㄐㄧㄡˇ ㄅㄨˊ ㄐㄧㄢˋ", "好久不見"],
  ["ㄨㄛˇ ㄔˊ ㄉㄠˋ ㄌㄜ˙", "我遲到了"], ["ㄨㄛˇ ㄎㄨㄞˋ ㄉㄠˋ ㄌㄜ˙","我快到了"],
  ["ㄒㄧㄣ ㄎㄨˇ ㄋㄧˇ ㄌㄜ˙","辛苦你了"], ["ㄓㄣ ㄉㄜ˙ ㄏㄣˇ ㄅㄤˋ","真的很棒"],
  ["ㄅㄨˋ ㄏㄠˇ ㄧˋ ㄙ˙","不好意思"],
  ["ㄐㄧㄣ ㄊㄧㄢ ㄊㄧㄢ ㄑㄧˋ ㄏㄣˇ ㄏㄠˇ","今天天氣很好"],
  ["ㄕㄡ ㄉㄠˋ ㄌㄜ˙", "收到了"], ["ㄊㄞˋ ㄏㄠˇ ㄌㄜ˙", "太好了"], ["ㄒㄧㄝˋ ㄒㄧㄝ˙ ㄋㄧˇ","謝謝你"], ["ㄒㄧㄥˋ ㄏㄨㄟˋ","幸會"], ["ㄉㄨㄟˋ ㄅㄨˋ ㄑㄧˇ","對不起"],
] as const) readings.set(toKeys(reading), word);
const next = createExampleGenerator(() => 0.82);
const seen = new Set<string>();
const counts: Record<string,number> = {};
let passed = 0;
for (;;) {
  const { text, mode, kind } = next("random");
  if (seen.has(text)) break;
  seen.add(text);
  counts[kind] = (counts[kind] ?? 0) + 1;
  function keyWord(keys: string) {
    const word = readings.get(keys.replaceAll(" ", ""));
    if (!word) throw Error("Missing expected reading for " + keys);
    return word;
  }
  let expected = text;
  if (kind !== "english") expected = expected.replace(/^[^，！]+/, keyWord);
  if (kind === "zhuyin") expected = expected.replace(/(?<=，)[^。]+/, keyWord);
  expected = expected.replace(/[A-Za-z]+/g, word => MISSPELLINGS[word] ?? word)
    .replace(/\bi has\b/g,"I have").replaceAll("以經","已經").replaceAll("因該","應該");
  const edits = analyze(text,{ mode,spacing:false,homophoneModel:true }, model.suggest, keyboardModel, englishModel).suggestions;
  const actual = applyEdits(text, edits.map(s => {
    const intended = readings.get(s.original.replaceAll(" ", ""));
    return {...s,replacement: intended && s.replacements.includes(intended) ? intended : s.replacements[0]!};
  }));
  if (actual === expected) passed++;
  else console.error({text,expected,actual});
}
console.log({counts, passed, total: seen.size});
if (passed !== seen.size || seen.size !== 182) process.exitCode = 1;
