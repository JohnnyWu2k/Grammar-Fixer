import { readEnglishModel } from "../../src/core/english-context";
import { protectedRanges } from "../../src/core/protected";
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";

const path = new URL("../.corpus/expanded/english/confidence.jsonl", import.meta.url);
let input = "";
let target = "";
const model = readEnglishModel(await Bun.file("src/data/english-context.bin").arrayBuffer(), {
  contextMargin: 0.5, cueMargin: 0.5, runnerUpMargin: 0.1,
  collect(range, word, features) {
    const corrected = input.slice(0, range.start) + word + input.slice(range.end);
    console.log(JSON.stringify([Number(corrected.toLowerCase() === target.toLowerCase()), ...features]));
  },
});

for await (const line of createInterface({ input: createReadStream(path) })) {
  const [damaged, clean] = JSON.parse(line);
  target = clean;
  for (input of [damaged, clean]) {
    Array.from(model.verbChanges(input, protectedRanges(input)));
  }
}
