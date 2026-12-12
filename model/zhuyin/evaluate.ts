import { analyze } from "../../src/core/analyze";
import { withZhuyinFourgrams } from "../../src/core/zhuyin-ranking";
import { readWikiModel } from "../../src/core/wiki-context";
import { decodeRankedZhuyin, decodeZhuyin, installZhuyinDictionary, toKeys } from "../../src/core/zhuyin";
import { FREQUENCY_WORDS } from "../../src/data/english.generated";

const assets = new URL("../../src/data/", import.meta.url);
const wiki = readWikiModel(await Bun.file(new URL("wiki-context.bin", assets)).arrayBuffer());
const model = withZhuyinFourgrams(wiki, await Bun.file(new URL("zhuyin-fourgrams.bin", assets)).arrayBuffer());
installZhuyinDictionary(await Bun.file(new URL("mcbopomofo.generated.txt", assets)).text());
const split = process.argv[2] ?? "test";
if (split !== "dev" && split !== "test") throw Error("Use dev or test");
const baseline = split === "test" ? process.env.GRAMMEND_BASELINE_ROOT : undefined;
const data = await Bun.file(baseline ? baseline + "/model/.corpus/zhuyin-test.jsonl"
  : new URL(`../.corpus/zhuyin-${split}.jsonl`, import.meta.url)).text();
const report = await Bun.file(baseline ? baseline + "/model/zhuyin/cases-report.json" : new URL("cases-report.json", import.meta.url)).json();
if (Bun.CryptoHasher.hash("sha256", data, "hex") !== report[split].sha256) {
  throw Error("Frozen Zhuyin case hash mismatch");
}
let rows = data.trim().split("\n");

const handwritten = split === "test" && process.argv.includes("--handwritten");
if (handwritten) {
  rows = (await Bun.file(new URL("handwritten.tsv", import.meta.url)).text()).trimEnd().split("\n").map(row => {
    const [before, phonetic, after, target, style] = row.split("\t") as [string, string, string, string, string];
    const syllables = phonetic.split(" ").map(toKeys);
    const keys = style === "marked" ? syllables.join(" ") : style === "joined" ? syllables.join("")
      : syllables.map(key => key.replace(/[3467]$/, "")).join("");
    return JSON.stringify(["", before, keys, after, target, style]);
  });
}

interface Counts {
  total: number;
  detected: number;
  exactFirst: number;
  exactTopFive: number;
}
const createCounts = (): Counts => ({ total: 0, detected: 0, exactFirst: 0, exactTopFive: 0 });

for (const learned of process.argv.includes("--learned-only") ? [true] : [false, true]) {
  const byStyle: Record<string, Counts> = {};
  const counts = createCounts();
  const decoder = createCounts();
  let offTargetRows = 0;
  for (const row of rows) {
    const [, before, keys, after, target, style] = JSON.parse(row) as [string, string, string, string, string, string];
    const text = before + keys + after;
    const suggestions = analyze(text, { mode: "auto", spacing: false }, undefined, learned ? model : undefined)
      .suggestions.filter(item => item.category === "zhuyin");
    const exact = suggestions.find(item => item.start === before.length && item.end === before.length + keys.length);
    const replacements = exact?.replacements;
    if (suggestions.some(item => item !== exact)) offTargetRows++;
    for (const meter of [counts, byStyle[style] ??= createCounts()]) {
      meter.total++;
      if (replacements) meter.detected++;
      if (replacements?.[0] === target) meter.exactFirst++;
      if (replacements?.includes(target)) meter.exactTopFive++;
    }
    const context = { before, after };
    const raw = learned ? decodeRankedZhuyin(keys, context, model) : decodeZhuyin(keys, context);
    decoder.total++;
    if (raw.length) decoder.detected++;
    if (raw[0]?.text === target) decoder.exactFirst++;
    if (raw.slice(0, 5).some(item => item.text === target)) decoder.exactTopFive++;
  }

  const testNegatives = [
    ...FREQUENCY_WORDS.filter((_, i) => i % 15 === 0),
    "Figma Firefox NVIDIA HTML Vite Supabase React TypeScript Firebase",
    "2026-12-09 192.168.0.1 v4.2.5 XJ-3542 M4 port 3024",
    "A7 CPU LPDDR5 UEFI GPU32 GitHub404 S3",
    "I need to check the address before you leave.",
    "Kyle said it's good. Zoë works at Bluemoss.",
    "https://example.com/su3cl3 `1l4fu04` su3cl3@example.com",
    "const debounceDelay = 350; user_id = 1234;",
    "明天要開會，請查看資料，先把結果備份。",
    "請用x64版本，網路卡支援Wi-Fi 6E。",
    "這批是M4 Pro，外箱的編號是XR-2026。",
    "按下Ctrl和Alt，再確認USB4埠是否可用。",
    "我用VSCode開啟src/main.ts，也試過vim。",
    "專案名稱叫Nginx，請更新nginx設定。",
    "將進度更新給Alice、Jo和Kai。",
    "這裡記為R2D2，右側是C3PO。",
    "填寫ID 503和序號u2a7，下一步請繼續。",
    "確認是否仍用HTTP2連線，再下載JSON。",
    "把ggwp貼到聊天室，也可傳給m7朋友。",
  ];
  const devNegatives = [
    ...FREQUENCY_WORDS.filter((_, i) => i % 15 === 2),
    "更新backlight驅動程式後請確認。",
    "開啟firmware設定頁再點擊確認。",
    "安裝hypervisor套件不會修改資料。",
    "核對x86_64套件的SHA256摘要。",
    "新增r4d2和k3p9型號的電路板。",
    "這個wifi裝置支援AX3000嗎？",
    "設備的序號為N5P-9857，請留存。",
    "備註欄輸入flimflam後送出。",
    "請用docker-compose.yml執行。",
    "保留原始叫作q3g4x的變數名稱。",
  ];
  const negatives = split === "dev" ? devNegatives : testNegatives;
  const falseEnglish = negatives.flatMap(input => analyze(input, { mode: "auto", spacing: false }, undefined,
    learned ? model : undefined).suggestions.some(item => item.category === "zhuyin") ? [input] : []);
  const wrongTopOne = counts.detected - counts.exactFirst;
  const missingExactSpan = counts.total - counts.detected;
  console.log(JSON.stringify({ split: handwritten ? "handwritten" : split, learned, counts, byStyle, decoder,
    wrongTopOne, missingExactSpan, offTargetRows, negatives: negatives.length, falseEnglish }));
}
