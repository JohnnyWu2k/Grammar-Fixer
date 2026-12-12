import { FREQUENCY_WORDS } from "../../src/data/english.generated";
import { readWikiModel } from "../../src/core/wiki-context";
import { decodeRankedZhuyin, installZhuyinDictionary } from "../../src/core/zhuyin";
import { keyboardDetectionFeatures, withZhuyinFourgrams } from "../../src/core/zhuyin-ranking";

const assets = new URL("../../src/data/", import.meta.url);
const wiki = readWikiModel(await Bun.file(new URL("wiki-context.bin", assets)).arrayBuffer());
const model = withZhuyinFourgrams(wiki, await Bun.file(new URL("zhuyin-fourgrams.bin", assets)).arrayBuffer());
installZhuyinDictionary(await Bun.file(new URL("mcbopomofo.generated.txt", assets)).text());
const cases = (await Bun.file(new URL(process.env.GRAMMEND_EXPANDED === "1"
  ? "../.corpus/expanded/zhuyin-train.jsonl" : "../.corpus/zhuyin-train.jsonl", import.meta.url)).text()).trim().split("\n");
const words = FREQUENCY_WORDS.filter((word, index) => index % 15 >= 3 && /^[a-z]{4,11}$/.test(word));

function sample(label: number, keys: string, before: string, after: string) {
  const context = { before, after };
  const candidate = decodeRankedZhuyin(keys, context, model).find(item => item.syllables >= 2);
  if (candidate) console.log(JSON.stringify([label, keyboardDetectionFeatures(model, keys, candidate, context)]));
}

for (let i = 0; i < cases.length; i += 3) {
  const [, before, keys, after] = JSON.parse(cases[i]!) as [string, string, string, string];
  sample(1, keys, before, after);
  // Use the same Han boundaries for the negatives. Pair each positive with
  // out-of-vocabulary English typos and synthetic alpha/numeric identifiers.
  const english = words[(i * 457 + 81) % words.length]!;
  const position = (i * 7) % (english.length - 1);
  const typo = english.slice(0, position) + english[position + 1] + english[position] + english.slice(position + 2);
  sample(0, typo, before, after);
  const id = i % 2 ? english.slice(0, 2) + (27 + i * 7).toString(36) : english.slice(0, 2) + (187 + i * 17);
  sample(0, id, before, after);
}
