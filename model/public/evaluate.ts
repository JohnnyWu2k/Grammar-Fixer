import { benchmark } from "../wiki/benchmark";
import { readWikiModel } from "../../src/core/wiki-context";
import { analyze } from "../../src/core/analyze";
import { applyEdits } from "../../src/core/edits";
import prior from "../legal/context.json";

const freeze = process.argv.includes("--freeze");
const bytes = await Bun.file(new URL("../../src/data/wiki-context.bin", import.meta.url)).arrayBuffer();
if (freeze && Bun.CryptoHasher.hash("sha256", bytes, "hex") !== prior["wiki-context.bin"].sha256) {
  throw Error("Freeze evaluation pairs with the preceding weights");
}
const model = readWikiModel(bytes);
const folder = new URL("../.corpus/public/combined/", import.meta.url);
const rows = new TextDecoder().decode(Bun.gunzipSync(await Bun.file(new URL("sentences.tsv.gz", folder)).bytes())).split("\n");
const groups = { criminal: "dM", civil: "dV", administrative: "dA", exams: "[ctns]", government: "(https|g)" };
const scores = {};
for (const [group,prefix] of Object.entries(groups)) {
  const path = new URL(group + ".json", folder);
  if (freeze) {
    const source = new URL(group + ".gz", folder);
    const held = rows.filter(row => new RegExp("^test\\t" + prefix).test(row));
    if (!held.length) throw Error("Missing held-out data for " + group);
    await Bun.write(source, Bun.gzipSync(held.join("\n") + "\n"));
    await Bun.write(path, JSON.stringify(await benchmark("test", model.homophones, source)));
  }
  const pairs = await Bun.file(path).text();
  const digest = Bun.CryptoHasher.hash("sha256",pairs,"hex");
  if (!freeze && (await Bun.file(new URL("before.json", import.meta.url)).json())[group].digest !== digest) {
    throw Error("Unexpected pairs");
  }
  let hits = 0, errors = 0, clean = 0, flagged = 0;
  for (const [input,target] of JSON.parse(pairs)) {
    const edits = analyze(input,{mode:"auto",spacing:false,homophoneModel:true},model.suggest).suggestions;
    if (input === target) {
      clean++;
      if (edits.length) flagged++;
    } else {
      errors++;
      if (edits.some(e => applyEdits(input,[{...e,replacement:e.replacements[0]!}]) === target)) hits++;
    }
  }
  Object.assign(scores,{[group]:{hits,errors,clean,flagged,digest}});
}
console.log(JSON.stringify(scores,null,2));
