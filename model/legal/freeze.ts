// Generate the two evaluation sets once with the preceding checkpoint.
import { benchmark } from "../wiki/benchmark";
import { readWikiModel } from "../../src/core/wiki-context";
import prior from "../exams/context.json";

const bytes = await Bun.file(new URL("../../src/data/wiki-context.bin", import.meta.url)).arrayBuffer();
if (Bun.CryptoHasher.hash("sha256", bytes, "hex") !== prior["wiki-context.bin"].sha256) {
  throw Error("Freeze evaluation pairs before training the legal corpus");
}
const model = readWikiModel(bytes);
const folder = new URL("../.corpus/legal/zh/", import.meta.url);
const rows = new TextDecoder().decode(Bun.gunzipSync(await Bun.file(new URL("sentences.tsv.gz", folder)).bytes())).split("\n");
for (const group of ["e", "j"]) {
  const source = new URL(group + ".gz", folder);
  const held = rows.filter(row => row.startsWith("test\t" + group));
  if (!held.length) throw Error("Missing held-out data");
  await Bun.write(source, Bun.gzipSync(held.join("\n") + "\n"));
  const pairs = await benchmark("test", model.homophones, source);
  await Bun.write(new URL(group + ".json", folder), JSON.stringify(pairs));
}
