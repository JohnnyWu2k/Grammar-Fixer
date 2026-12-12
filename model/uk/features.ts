import { readEnglishModel } from "../../src/core/english-context";
import { protectedRanges } from "../../src/core/protected";
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";

let input = "", target = "", source = 0, clean = 0;
const model = readEnglishModel(await Bun.file("src/data/english-context.bin").arrayBuffer(), {
  contextMargin: 0, cueMargin: 0, runnerUpMargin: 0, useTrees: true,
  collect(range, word, features) {
    const corrected = input.slice(0, range.start) + word + input.slice(range.end);
    const hit = Number(corrected.toLowerCase() === target.toLowerCase());
    process.stdout.write(new Uint8Array(new Float32Array([source, clean, hit, ...features]).buffer));
  },
});
for (const path of ["expanded/english/confidence.jsonl", "global/train.jsonl", "global/other.jsonl", "english/cases-dev.jsonl"]) {
  for await (const line of createInterface({ input: createReadStream("model/.corpus/" + path) })) {
    const row = JSON.parse(line);
    const [damaged, expected] = source ? row.slice(1) : row;
    target = expected;
    for (input of [damaged, expected]) {
      clean = Number(input === expected);
      Array.from(model.verbChanges(input, protectedRanges(input)));
    }
  }
  source++;
}
