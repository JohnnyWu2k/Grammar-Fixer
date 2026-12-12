import { benchmark } from "../wiki/benchmark";
import { readWikiModel } from "../../src/core/wiki-context";
import { analyze } from "../../src/core/analyze";
import { applyEdits } from "../../src/core/edits";

const model = readWikiModel(await Bun.file("src/data/wiki-context.bin").arrayBuffer());
const corpus = new URL("../.corpus/civil/sentences.tsv.gz", import.meta.url);
const frozen = new URL("../.corpus/civil/test.json", import.meta.url);
const create = process.argv.includes("--freeze");
if (create) {
  await Bun.write(frozen, JSON.stringify(await benchmark("test", model.homophones, corpus)));
}
const sets = {
  civil: frozen,
  previous: new URL("../.corpus/public/combined/civil.json", import.meta.url),
};
const scores = {};
for (const [name, path] of Object.entries(sets)) {
  const text = await Bun.file(path).text();
  const hash = Bun.CryptoHasher.hash("sha256",text,"hex");
  if (!create && (await Bun.file("model/civil/before.json").json())[name].hash !== hash) {
    throw Error("Changed benchmark");
  }
  let hits=0, errors=0, clean=0, flagged=0, extra=0, first=0;
  for (const [input, target] of JSON.parse(text)) {
    const suggestions = analyze(input,{mode:"auto",spacing:false,homophoneModel:true},model.suggest).suggestions;
    if (input === target) {
      clean++;
      if (suggestions.length) flagged++;
    } else {
      errors++;
      const matches=suggestions.map(edit => applyEdits(input,[{...edit,replacement:edit.replacements[0]!}]) === target);
      if (matches.includes(true)) hits++;
      if (matches[0]) first++;
      extra += matches.filter(v=>!v).length;
    }
  }
  if (!errors || !clean) throw Error("Empty evaluation");
  Object.assign(scores,{[name]:{hits,errors,first,extra,clean,flagged,hash}});
}
console.log(JSON.stringify(scores,null,2));
