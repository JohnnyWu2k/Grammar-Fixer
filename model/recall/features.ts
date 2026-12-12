import {readWikiModel} from "../../src/core/wiki-context";
import {reviewFeatures} from "../../src/core/review-features";
import {benchmark} from "../wiki/benchmark";
import news from "./news.json";
const civil = process.argv.includes("--civil");
const report = civil ? await Bun.file(new URL("../civil/report.json",import.meta.url)).json() : news;

const model=readWikiModel(await Bun.file("src/data/wiki-context.bin").arrayBuffer());
const source=new URL(civil ? "../.corpus/civil/sentences.tsv.gz" : "../.corpus/recall/sentences.tsv.gz",import.meta.url);
if (Bun.CryptoHasher.hash("sha256",await Bun.file(source).bytes(),"hex")!==report.sha256) throw Error("Corpus changed");
const rows=await benchmark("train",model.homophones,source);
const writer=Bun.stdout.writer();
for(const [input,target] of rows) {
  for(const c of model.rankHomophones(input)) {
    if(c.score < -4) continue;
    const correct=input.slice(0,c.start)+c.replacement+input.slice(c.start+1)===target;
    writer.write(new Float32Array([Number(correct),...reviewFeatures(input,c,model)]));
  }
  if(writer.bytesWritten>1048576) await writer.flush();
}
await writer.flush();
