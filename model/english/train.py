"""Train shared contextual weights for English spelling and verb-form correction."""
import gzip
import hashlib
import heapq
import json
import math
from collections import Counter, defaultdict
import os
import random
import struct

# Use deterministic small full-batch updates on the CPU.
os.environ["OPENBLAS_NUM_THREADS"] = "1"
import numpy as np

from training_data import ROOT, WORK, corpus, corruption, inputs, segments

BASE = 65536
PAIR_LIMIT = 190_000
TRIPLE_LIMIT = 350_000
WIDTH = 15


def pair_key(a, b):
    return a * BASE + b


def triple_key(a, b, c):
    return (a * BASE + b) * BASE + c


def frequent(counts, maximum):
    return {key: quantize(count) for key, count in heapq.nlargest(
        maximum, ((key, count) for key, count in counts.items() if count >= 2),
        key=lambda item: (item[1], -item[0]))}


def quantize(count):
    return min(255, round(16 * math.log2(count + 1)))


def features(word, context, is_verb, uni, pairs, triples):
    a, b, c, d = context
    u = uni[word] / 53
    left = pairs.get(pair_key(b, word), 0) / 53
    right = pairs.get(pair_key(word, c), 0) / 53
    head = triples.get(triple_key(a, b, word), 0) / 53
    middle = triples.get(triple_key(b, word, c), 0) / 53
    tail = triples.get(triple_key(word, c, d), 0) / 53
    maximum = max(head, middle, tail)
    return (u, left, right, head, middle, tail, min(left, right), maximum, min(head, tail),
            float(u > 0), is_verb * u, is_verb * left, is_verb * right, is_verb * middle, is_verb * maximum)


def spelling_index(vocabulary):
    index = defaultdict(list)
    for word in vocabulary:
        if 5 <= len(word) <= 19:
            for key in sorted({word, *(word[:i] + word[i + 1:] for i in range(len(word)))}):
                index[key].append(word)
    return index


def alternate(wrong, correct, index, rng):
    # Same noisy input, plausible near neighbors. Exact distance is verified by
    # the shared browser spelling index at inference time.
    keys = {wrong, *(wrong[:i] + wrong[i + 1:] for i in range(len(wrong)))}
    choices = sorted({word for key in keys for word in index.get(key, ())
                      if word != correct and abs(len(word) - len(wrong)) <= 1})
    return rng.choice(choices) if choices else None


def main():
    seed_vocabulary, forms = inputs()
    additional = Counter()
    for split, _, sentence in corpus():
        if split == "train":
            additional.update(word for chunk in segments(sentence) for raw, word, _ in chunk
                              if raw == word and 5 <= len(word) <= 24 and word.isalpha()
                              and word not in seed_vocabulary)
    added = sorted(word for word, count in additional.most_common(15_000) if count >= 24)
    vocabulary = {word: i + 1 for i, word in enumerate([*seed_vocabulary, *added])}
    del additional
    if len(vocabulary) >= BASE:
        raise ValueError("Vocabulary exceeds packed token size")
    uni, bi, tri = Counter(), Counter(), Counter()
    total = 0
    for split, _, sentence in corpus():
        if split != "train":
            continue
        total += 1
        for chunk in segments(sentence):
            tokens = [vocabulary.get(word, 0) for _, word, _ in chunk]
            uni.update(tokens)
            bi.update(pair_key(a, b) for a, b in zip(tokens, tokens[1:]) if a and b)
            tri.update(triple_key(a, b, c) for a, b, c in zip(tokens, tokens[1:], tokens[2:]) if a and b and c)
    expected = json.loads((WORK / "corpus.json").read_text())["counts"]["train"]
    if total != expected:
        raise ValueError(f"Expected {expected} training rows, got {total}")
    unigrams = [0] + [quantize(uni[i]) for i in range(1, len(vocabulary) + 1)]
    pairs = frequent(bi, PAIR_LIMIT)
    triples = frequent(tri, TRIPLE_LIMIT)
    del uni, bi, tri
    index = spelling_index(vocabulary)
    rng = random.Random(120270)
    diffs = np.empty((2 * total, WIDTH), dtype=np.float32)
    n = 0
    counts = Counter()
    for split, _, sentence in corpus():
        if split != "train":
            continue
        category = "spelling" if counts["spelling"] == counts["verb"] else "verb"
        counts[category] += 1
        chunk, i, raw, wrong, _ = corruption(segments(sentence), seed_vocabulary, forms, category, rng)
        correct = raw.lower()
        neighbors = tuple(vocabulary.get(chunk[j][1], 0) if 0 <= j < len(chunk) else 0
                          for j in (i - 2, i - 1, i + 1, i + 2))
        verb = int(category == "verb")
        a = np.asarray(features(vocabulary[correct], neighbors, verb, unigrams, pairs, triples))
        alternatives = [wrong.lower()]
        if not verb:
            other = alternate(wrong.lower(), correct, index, rng)
            if other:
                alternatives.append(other)
        for option in alternatives:
            b = features(vocabulary.get(option, 0), neighbors, verb, unigrams, pairs, triples)
            diffs[n] = a - b
            n += 1

    matrix = diffs[:n]
    scales = np.maximum(.3, np.sqrt(np.mean(matrix * matrix, axis=0)))
    matrix /= scales
    weights = np.zeros(WIDTH, dtype=np.float32)
    for _ in range(100):
        margin = np.clip(matrix @ weights, -35, 35)
        gradient = matrix.T @ (1 / (1 + np.exp(margin))) / n - .025 * weights
        weights += .5 * gradient
    weights = [round(float(weight / scale), 6) for weight, scale in zip(weights, scales)]
    data = json.dumps({"vocabulary": list(vocabulary), "weights": weights}, separators=(",", ":")).encode()
    output = bytearray(b"EN01" + struct.pack(">III", len(data), len(pairs), len(triples)) + data)
    output.extend(unigrams)
    for rows, size in [(pairs, 4), (triples, 6)]:
        for key, value in sorted(rows.items()):
            output.extend(key.to_bytes(size, "big"))
            output.append(value)
    destination = ROOT / "src/data/english-context.bin"
    temporary = destination.with_suffix(".part")
    temporary.write_bytes(output)
    temporary.replace(destination)
    attribution = ROOT / "public/english-context-articles.txt.gz"
    attribution.write_bytes(gzip.compress((WORK / "articles.txt").read_bytes(), mtime=0))
    report = {"trainingSentences": total, "labelledSpelling": counts["spelling"],
              "labelledVerbForm": counts["verb"], "rankComparisons": n,
              "vocabulary": len(vocabulary), "learnedWords": len(added), "bigrams": len(pairs), "trigrams": len(triples),
              "bytes": len(output), "sha256": hashlib.sha256(output).hexdigest()}
    (WORK / "weights.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
