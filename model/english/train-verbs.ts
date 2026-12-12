// Train a masked inflection ranker on complete words from the training partition.
// The observed word wins against all its alternative inflections at each position.
import {
  VERB_FEATURES, VERB_RANK_BUCKETS, scoreVerb, verbContext, verbFeatures, verbForms,
} from "../../src/core/english-verb-ranker";
import { createHash } from "node:crypto";
import { readFileSync, renameSync } from "node:fs";

const argv = process.argv.slice(2);
if (argv.length > 1) throw Error("Optional argument: number of epochs");
const epochs = Number(argv[0] ?? "2");
if (!Number.isInteger(epochs) || epochs < 1 || epochs > 10) throw Error("Invalid epoch count");

const exams = process.env.GRAMMEND_EXAMS === "1";
const continuation = exams ? "exams" : "taiwan";
const taiwan = exams || process.env.GRAMMEND_TAIWAN === "1";
const examRate = Number(process.env.GRAMMEND_EXAM_RATE ?? "0.00015");
if (exams && !(examRate > 0 && examRate <= 0.015)) throw Error("Invalid exam learning rate");
const extend = taiwan || process.env.GRAMMEND_EXPANDED === "1";
const cache = new URL(taiwan ? `../.corpus/${continuation}/en/` : extend ? "../.corpus/expanded/english/" : "../.corpus/english/", import.meta.url);
const expected = JSON.parse(await Bun.file(new URL(taiwan ? `../${continuation}/en.json` : extend ? "../expanded/en-corpus.json" : "corpus-report.json", import.meta.url)).text());
const source = Bun.file(new URL("sentences.tsv.gz", cache));
const sourceHash = createHash("sha256").update(readFileSync(new URL("sentences.tsv.gz", cache))).digest("hex");
if (sourceHash !== expected.sha256) throw Error("Original corpus hash mismatch");
const asset = Bun.file(new URL("../../src/data/english-context.bin", import.meta.url));
const original = new Uint8Array(await asset.arrayBuffer());
const originalView = new DataView(original.buffer);
if (!["EN01", "EN02"].includes(new TextDecoder().decode(original.subarray(0, 4)))) throw Error("Unknown context format");
const metadataSize = originalView.getUint32(4);
const metadata = JSON.parse(new TextDecoder().decode(original.subarray(16, 16 + metadataSize)));
const oldLength = 16 + metadataSize + metadata.vocabulary.length + 1
  + originalView.getUint32(8) * 5 + originalView.getUint32(12) * 7;
const previous = original.slice(0, oldLength);
previous[3] = 0x31;
const previousHash = createHash("sha256").update(previous).digest("hex");
const previousReport = JSON.parse(await Bun.file(new URL("weights-report.json", import.meta.url)).text());
if (previousHash !== previousReport.sha256) throw Error("Unexpected preceding English context table");

const weights = new Float32Array(VERB_RANK_BUCKETS);
const scale = 256;
const initialHash = createHash("sha256").update(original).digest("hex");
if (extend) {
  const trained = await Bun.file(new URL(exams ? "../taiwan/verbs.json" : taiwan ? "../expanded/verbs.json" : "verb-weights-report.json", import.meta.url)).json();
  if (initialHash !== trained.sha256 || (!taiwan && expected.previous !== trained.sourceSha256) || trained.scale !== scale) {
    throw Error("Unexpected initial verb model");
  }
  for (let i = 0; i < weights.length; i++) {
    weights[i] = originalView.getInt16(oldLength + 2 * i, true) / scale;
  }
}
const gradients = new Float32Array(VERB_RANK_BUCKETS);
const indices = Array.from({ length: 24 }, () => new Int32Array(VERB_FEATURES));
const scores = new Float64Array(indices.length);
const windows = /[a-z]+(?:'[a-z]+)*(?:[ \t]+[a-z]+(?:'[a-z]+)*)*/gi;
const prefix = "train\t";
let positions = 0;
let alternativesSeen = 0;

for (let epoch = 0; epoch < epochs; epoch++) {
  let seen = 0;
  let pending = "";
  const rate = (exams ? examRate : taiwan ? 0.015 : extend ? 0.045 : 0.16) / (1 + epoch * 0.3);
  for await (const block of source.stream().pipeThrough(new DecompressionStream("gzip"))
    .pipeThrough(new TextDecoderStream())) {
    const rows = (pending + block).split("\n");
    pending = rows.pop()!;
    for (const row of rows) {
      if (!row.startsWith(prefix)) continue;
      seen++;
      const sentence = row.slice(row.indexOf("\t", prefix.length) + 1).toLowerCase();
      for (const chunk of sentence.matchAll(windows)) {
        const tokens = chunk[0].split(/[ \t]+/);
        if (tokens.length < 2) continue;
        for (let i = 0; i < tokens.length; i++) {
          const word = tokens[i]!;
          const forms = verbForms(word);
          if (!forms) continue;
          const context = verbContext(tokens.slice(Math.max(0, i - 4), i), tokens.slice(i + 1, i + 5));
          const expected = forms.findIndex(form => form.word === word);
          if (forms.length > indices.length || expected === -1) throw Error("Bad inflection set");
          let maximum = -Infinity;
          for (const [j, form] of forms.entries()) {
            verbFeatures(context, form, indices[j]!);
            scores[j] = scoreVerb(weights, indices[j]!);
            maximum = Math.max(maximum, scores[j]!);
          }
          let sum = 0;
          for (let j = 0; j < forms.length; j++) {
            const likelihood = Math.exp(scores[j]! - maximum);
            scores[j] = likelihood;
            sum += likelihood;
          }
          for (let j = 0; j < forms.length; j++) {
            const delta = Number(j === expected) - scores[j]! / sum;
            const square = delta * delta;
            for (const slot of indices[j]!) {
              gradients[slot] = gradients[slot]! + square;
              weights[slot] = weights[slot]! + rate * delta / Math.sqrt(2 + gradients[slot]!);
            }
          }
          positions++;
          alternativesSeen += forms.length - 1;
        }
      }
    }
  }
  if (pending || seen !== expected.counts.train) throw Error("Incomplete training partition");
  console.log(JSON.stringify({ epoch: epoch + 1, sentences: seen, positions, alternativesSeen }));
}

const quantized = new Uint8Array(weights.length * 2);
const quantizedView = new DataView(quantized.buffer);
for (let i = 0; i < weights.length; i++) {
  quantizedView.setInt16(2 * i, Math.max(-32768, Math.min(32767, Math.round(weights[i]! * scale))), true);
}
const combined = new Uint8Array(previous.byteLength + quantized.byteLength);
combined.set(previous);
combined[3] = 0x32;
combined.set(quantized, previous.byteLength);
const temporary = new URL("../../src/data/english-context.bin.part", import.meta.url);
await Bun.write(temporary, combined);
renameSync(temporary, new URL("../../src/data/english-context.bin", import.meta.url));
const report = {
  examRate: exams ? examRate : undefined,
  initialSha256: extend ? initialHash : undefined,
  trainingSentences: expected.counts.train, epochs, maskedVerbPositions: positions,
  alternativesSeen, buckets: weights.length, scale, baseSha256: previousHash, sourceSha256: sourceHash,
  bytes: combined.byteLength, sha256: createHash("sha256").update(combined).digest("hex"),
};
await Bun.write(new URL(taiwan ? `../${continuation}/verbs.json` : extend ? "../expanded/verbs.json" : "verb-weights-report.json", import.meta.url), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report));
