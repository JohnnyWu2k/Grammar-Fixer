import { readWikiModel } from "../../src/core/wiki-context";
import { installZhuyinDictionary, zhuyinRankingPool } from "../../src/core/zhuyin";
import { rankingFeatures, withZhuyinFourgrams } from "../../src/core/zhuyin-ranking";

const assets = new URL("../../src/data/", import.meta.url);
const casesUrl = new URL(process.env.GRAMMEND_EXPANDED === "1"
  ? "../.corpus/expanded/zhuyin-train.jsonl" : "../.corpus/zhuyin-train.jsonl", import.meta.url);
const corpus = (await Bun.file(casesUrl).text()).trim().split("\n");
const wiki = readWikiModel(await Bun.file(new URL("wiki-context.bin", assets)).arrayBuffer());
const model = withZhuyinFourgrams(wiki, await Bun.file(new URL("zhuyin-fourgrams.bin", assets)).arrayBuffer());
installZhuyinDictionary(await Bun.file(new URL("mcbopomofo.generated.txt", assets)).text());
for (const row of corpus) {
  const [, before, keys, after, target] = JSON.parse(row) as [string, string, string, string, string];
  const context = { before, after };
  const pool = zhuyinRankingPool(keys, context, model);
  const samples = pool.map(candidate => [candidate.text === target, rankingFeatures(model, candidate, context)]);
  console.log(JSON.stringify(samples));
}
