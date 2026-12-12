"""Fit the spelling ranker to near-neighbor choices from training articles."""
import gzip
import hashlib
import json
import os
import random
import struct

os.environ["OPENBLAS_NUM_THREADS"] = "1"

import numpy as np

from train import features, spelling_index
from training_data import ROOT, WORK, corpus, corruption, inputs, segments

SEED = 57911
TRAIN_SENTENCES = 250_000
WIDTH = 10


def one_edit(a, b):
    if abs(len(a) - len(b)) > 1:
        return False
    i = 0
    limit = min(len(a), len(b))
    while i < limit and a[i] == b[i]:
        i += 1
    if len(a) == len(b):
        return (a[i + 1:] == b[i + 1:] or
                (i + 1 < limit and a[i] == b[i + 1] and a[i + 1] == b[i]
                 and a[i + 2:] == b[i + 2:]))
    return a[i + 1:] == b[i:] if len(a) > len(b) else a[i:] == b[i + 1:]


def read_evidence():
    payload = (ROOT / "src/data/english-context.bin").read_bytes()
    if payload[:4] not in (b"EN01", b"EN02"):
        raise ValueError("Unknown English context format")
    metadata_length, pair_count, triple_count = struct.unpack_from(">III", payload, 4)
    start = 16 + metadata_length
    model = json.loads(payload[16:start])
    vocabulary = {word: i + 1 for i, word in enumerate(model["vocabulary"])}
    unigram = payload[start:start + len(vocabulary) + 1]
    start += len(vocabulary) + 1
    pairs = {}
    for _ in range(pair_count):
        pairs[int.from_bytes(payload[start:start + 4], "big")] = payload[start + 4]
        start += 5
    triples = {}
    for _ in range(triple_count):
        triples[int.from_bytes(payload[start:start + 6], "big")] = payload[start + 6]
        start += 7
    original = b"EN01" + payload[4:start]
    base_report = json.loads((ROOT / "model/english/weights-report.json").read_text())
    if hashlib.sha256(original).hexdigest() != base_report["sha256"]:
        raise ValueError("Unexpected training evidence table")
    return vocabulary, unigram, pairs, triples, model["weights"][:WIDTH]


def main():
    extended = os.environ.get("GRAMMEND_EXPANDED") == "1"
    directory = ROOT / "model/.corpus/expanded/english" if extended else WORK
    source = directory / "sentences.tsv.gz"
    report_path = "model/expanded/en-corpus.json" if extended else "model/english/corpus-report.json"
    report = json.loads((ROOT / report_path).read_text())
    with source.open("rb") as file:
        source_hash = hashlib.file_digest(file, "sha256").hexdigest()
    if source_hash != report["sha256"]:
        raise ValueError("Original corpus hash mismatch")

    vocabulary, unigram, pairs, triples, prior = read_evidence()
    if extended:
        previous = json.loads((ROOT / "model/english/spelling-weights-report.json").read_text())
        weights_file = ROOT / "src/data/english-spelling-ranker.json"
        if hashlib.sha256(weights_file.read_bytes()).hexdigest() != previous["sha256"]:
            raise ValueError("Expected the original spelling weights")
        prior = json.loads(weights_file.read_text())
    original_vocabulary, forms = inputs()
    index = spelling_index(original_vocabulary)
    randomizer = random.Random(SEED)
    accepted = 0
    comparisons = []
    sentences = 0
    target = 500_000 if extended else TRAIN_SENTENCES
    sample_stride = max(1, round(report["counts"]["train"] / target))
    for split, _, sentence in corpus(directory):
        if split != "train":
            continue
        # Interleave deterministic samples across all corpus shards.
        if randomizer.randrange(sample_stride):
            continue
        sentences += 1
        chunk, i, raw, wrong, _ = corruption(segments(sentence), original_vocabulary, forms, "spelling", randomizer)
        correct = raw.lower()
        wrong = wrong.lower()
        keys = {wrong, *(wrong[:i] + wrong[i + 1:] for i in range(len(wrong)))}
        alternatives = sorted({word for key in keys for word in index.get(key, ())
                               if word != correct and one_edit(wrong, word)})
        if alternatives:
            neighbors = tuple(vocabulary.get(chunk[j][1], 0) if 0 <= j < len(chunk) else 0
                              for j in (i - 2, i - 1, i + 1, i + 2))
            winner = np.asarray(features(vocabulary[correct], neighbors, 0, unigram, pairs, triples)[:WIDTH])
            for alternative in alternatives:
                alternative_features = features(vocabulary[alternative], neighbors, 0, unigram, pairs, triples)[:WIDTH]
                comparisons.append(winner - alternative_features)
            accepted += 1
        if sentences == target:
            break

    matrix = np.asarray(comparisons, dtype=np.float32)
    scales = np.maximum(0.3, np.sqrt(np.mean(matrix * matrix, axis=0)))
    matrix /= scales
    start = np.asarray(prior, dtype=np.float32) * scales
    weights = start.copy()
    for _ in range(100):
        margins = np.clip(matrix @ weights, -35, 35)
        weights += 0.42 * (matrix.T @ (1 / (1 + np.exp(margins))) / len(matrix) - 0.035 * (weights - start))
    coefficients = [round(float(weight / scale), 6) for weight, scale in zip(weights, scales)]
    payload = json.dumps(coefficients, separators=(",", ":")) + "\n"
    (ROOT / "src/data/english-spelling-ranker.json").write_text(payload)
    result = {"trainingSentences": sentences, "ambiguousCases": accepted, "rankComparisons": len(comparisons),
              "sourceSha256": source_hash, "sha256": hashlib.sha256(payload.encode()).hexdigest()}
    if extended:
        result["initialSha256"] = previous["sha256"]
        (ROOT / "public/english-context-articles.txt.gz").write_bytes(
            gzip.compress((directory / "articles.txt").read_bytes(), mtime=0))
    destination = "model/expanded/spelling.json" if extended else "model/english/spelling-weights-report.json"
    (ROOT / destination).write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
