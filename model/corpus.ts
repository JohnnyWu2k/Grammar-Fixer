// Emit [source, target, group] pairs as JSONL, for offline training only.
import { CHINESE_FIXED_TYPOS, CHINESE_TYPOS } from "../src/data/chinese";
import { COMMON_WORDS, MISSPELLINGS } from "../src/data/english";
import { FREQUENCY_WORDS } from "../src/data/english.generated";
import { ENGLISH_VERBS } from "../src/data/english-verbs";
import { ZHUYIN_LEXICON } from "../src/data/zhuyin";
import { toKeys } from "../src/core/zhuyin-keys";
import { analyze } from "../src/core/analyze";
import { applyEdits } from "../src/core/edits";

const emit = (group: string, input: string, target = input) =>
  console.log(JSON.stringify([input, target, group]));
for (const [group, rows] of [
  ["fixed", CHINESE_FIXED_TYPOS], ["phrases", CHINESE_TYPOS], ["spelling", Object.entries(MISSPELLINGS)],
] as const) for (const [a, b] of rows) emit(group, a, b);
for (const word of new Set([...COMMON_WORDS, ...FREQUENCY_WORDS])) emit("known", word);

// Pronunciation pairs express candidate compatibility only. They do not establish
// that a particular user's keystrokes should always be converted to one word.
for (const line of ZHUYIN_LEXICON.trim().split("\n")) {
  const [word, reading] = line.split("|");
  emit("curated-reading", toKeys(reading!), word!);
}
const dictionary = await Bun.file(new URL("../src/data/mcbopomofo.generated.txt", import.meta.url)).text();
for (const line of dictionary.trim().split("\n")) {
  if (line.startsWith("#")) continue;
  const [keys, word] = line.split("|");
  emit("dictionary-reading", keys!.replaceAll(" ", ""), word!);
}

function teacher(group: string, input: string, spacing = false) {
  const edits = analyze(input, { mode: "auto", spacing }).suggestions
    .filter(s => s.category !== "zhuyin" && s.replacements.length === 1);
  emit(group, input, applyEdits(input, edits.map(s => ({ ...s, replacement: s.replacements[0]! }))));
}

function grid(left: string, middle: string, right: string) {
  for (const a of left.split("|")) for (const b of right.split("|")) teacher("zh-context", a + middle + b);
}
grid("", "盡然", "會|能|是|有|敢|還|連|也");
grid("我|可|足|難", "以經", "抵達|歷|驗|由|營|理|紀|費|濟|銷|典|手|商");
grid("請|讓我|我們|他想|她想", "在一次", "確認|試試|說明|檢查|嘗試|測試|閱讀|核對");
grid("仔細|認真|耐心|慢慢|清楚|快速", "的", "檢查|閱讀|聆聽|說明|解釋|回答|處理|完成|記錄|走過來");
grid("跑|走|做|寫|打|說|表現", "的", "很快|很慢|很清楚|很好|很順利|太慢|太快");
grid("是否", "有沒有", "收到|看到|完成|確認|更新|問題|需要");
grid("大約三|大約24|大約五十", "","分鐘左右|小時左右|公分左右|公里左右|人左右|天左右");
grid("請|麻煩|稍後|下次", "在", "試一次|試試看|確認一次|核對一次|檢查一次|說一次|想一想");
grid("我|他|她|我們|你們", "再", "家裡|教室裡|辦公室裡|現場等");
grid("已|已經|尚未|還沒|請先", "完程", "作業|任務|手續|報名|設定|申請");
grid("請|記得|務必", "付上", "檔案|文件|收據|證明|截圖");
grid("收到|寄出|轉寄|撰寫|這封|一封", "郵見", "");
grid("感到|覺得|令人", "安新", "");
for (const v of ENGLISH_VERBS) {
  for (const text of [`He ${v.base} today.`, `They ${v.third} often.`, `Yesterday I ${v.base}.`,
    `Tomorrow she ${v.past}.`, `She ${v.ing} today.`, `She can ${v.third}.`,
    `We have ${v.past} today.`, `He is ${v.base} now.`, `We should of ${v.participle}.`])
    teacher("verb", text);
}
for (const text of ["i agree.", "He isn't tired.", "They isn't tired.", "We was there.", "Yesterday she is here.",
  "The results is clear.", "He have time.", "They doesn't know.", "a apple", "a hour", "a MRI", "an URL",
  "a SQL query", "an university", "a one time thing", "a NASA project", "I had had enough.",
  ...("the a an and or to of in on for with".split(" ").map(w => w + " " + w)), "Hello,world", "中A文", "I knew that that was true."])
  teacher("en-context", text, true);
for (const line of (await Bun.file(new URL("./train.txt", import.meta.url)).text()).trim().split("\n")) {
  const label = line.match(/\[([在再])\]/)![1]!;
  emit("previous-training", line.replace(/\[.\]/, label === "再" ? "在" : "再"), line.replace(/\[.\]/, label));
}
for (const line of (await Bun.file(new URL("./context.tsv", import.meta.url)).text()).trim().split("\n")) {
  const [a,b] = line.split("\t");
  emit("context",a!,b ?? a!);
}

// Replay only inputs actually exercised by the checked-in correction tests.
const { mkdtempSync, rmSync } = await import("node:fs");
const { tmpdir } = await import("node:os");
const { join } = await import("node:path");
const temp = mkdtempSync(join(tmpdir(), "grammar-rule-fixtures-"));
try {
  const fixtureFile = join(temp, "rows");
  const replay = Bun.spawnSync([process.execPath, "test", "--preload", "./model/capture-fixtures.ts",
    "./tests/unit/analysis.test.ts", "./tests/unit/chinese.test.ts", "./tests/unit/zhuyin.test.ts"],
  { env: { ...process.env, GF_TRAINING_FIXTURES: fixtureFile } });
  if (replay.exitCode) throw new Error(replay.stderr.toString());
  const { installZhuyinDictionary } = await import("../src/core/zhuyin");
  installZhuyinDictionary(dictionary);
  for (const line of new Set((await Bun.file(fixtureFile).text()).trim().split("\n"))) {
    const [input, opts] = JSON.parse(line);
    const edits = analyze(input, opts).suggestions.filter(s => s.replacements.length === 1);
    emit("unit-fixture", input, applyEdits(input, edits.map(s => ({ ...s, replacement: s.replacements[0]! }))));
  }
} finally {
  rmSync(temp, { recursive: true, force: true });
}
