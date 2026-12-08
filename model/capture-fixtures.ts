// Loaded only by the offline training subprocess running the repository's unit fixtures.
import { appendFileSync } from "node:fs";
import { plugin } from "bun";
const destination = process.env.GF_TRAINING_FIXTURES;
if (!destination) throw new Error("Offline fixture destination required");
Object.assign(globalThis, { captureRuleFixture(text: string, options: unknown) {
  if (text.length <= 400) appendFileSync(destination, JSON.stringify([text,options]) + "\n");
} });
plugin({ name: "capture-offline-rules", setup(builder) {
  builder.onLoad({ filter: /\/core\/analyze\.ts$/ }, async ({ path }) => {
    const source = await Bun.file(path).text();
    return { loader: "ts", contents: source.replace("const protectedText = protectedRanges(text);",
      "globalThis.captureRuleFixture(text,options); const protectedText = protectedRanges(text);") };
  });
} });
