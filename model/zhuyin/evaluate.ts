import { analyze } from "../../src/core/analyze";
import { readWikiModel } from "../../src/core/wiki-context";
import { decodeRankedZhuyin, decodeZhuyin, installZhuyinDictionary, toKeys } from "../../src/core/zhuyin";
import { FREQUENCY_WORDS } from "../../src/data/english.generated";

const assets = new URL("../../src/data/", import.meta.url);
const model = readWikiModel(await Bun.file(new URL("wiki-context.bin", assets)).arrayBuffer());
installZhuyinDictionary(await Bun.file(new URL("mcbopomofo.generated.txt", assets)).text());
const split = process.argv[2] ?? "test";
if (split !== "dev" && split !== "test") throw Error("Use dev or test");
let rows = (await Bun.file(new URL(`../.corpus/zhuyin-${split}.jsonl`, import.meta.url)).text()).trim().split("\n");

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

for (const learned of [false, true]) {
  const byStyle: Record<string, Counts> = {};
  const counts = createCounts();
  const decoder = createCounts();
  for (const row of rows) {
    const [, before, keys, after, target, style] = JSON.parse(row) as [string, string, string, string, string, string];
    const text = before + keys + after;
    const replacements = analyze(text, { mode: "auto", spacing: false }, undefined, learned ? model : undefined)
      .suggestions.find(item => item.category === "zhuyin" && item.start === before.length
        && item.end === before.length + keys.length)?.replacements;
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

  const negatives = [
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
  const falseEnglish = negatives.flatMap(input => analyze(input, { mode: "auto", spacing: false }, undefined,
    learned ? model : undefined).suggestions.some(item => item.category === "zhuyin") ? [input] : []);
  console.log(JSON.stringify({ split: handwritten ? "handwritten" : split, learned, counts, byStyle, decoder,
    negatives: negatives.length, falseEnglish }));
}
