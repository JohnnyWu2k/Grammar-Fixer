"""Fit a same-tone correction ranker from the established Wikipedia training split."""
from collections import Counter
import json
import math
import os
from pathlib import Path
import random
import re
from struct import unpack_from

# Small dense batches benefit from one BLAS worker.
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
from corpus_parts import checksum, read_rows

PUBLIC = os.environ.get("GRAMMEND_PUBLIC") == "1"
LEGAL = PUBLIC or os.environ.get("GRAMMEND_LEGAL") == "1"
EXAMS = LEGAL or os.environ.get("GRAMMEND_EXAMS") == "1"
TAIWAN = os.environ.get("GRAMMEND_TAIWAN") == "1"
EXPANDED = EXAMS or TAIWAN or os.environ.get("GRAMMEND_EXPANDED") == "1"
DIRECTORY = "public/combined" if PUBLIC else "legal/combined" if LEGAL else "exams/combined" if EXAMS else "taiwan/combined" if TAIWAN else "expanded" if EXPANDED else ""
CORPUS = ROOT / "model/.corpus" / DIRECTORY / "sentences.tsv.gz"
OUTPUT = ROOT / "src/data/wiki-homophone-ranker.json"
MODEL = ROOT / "src/data/wiki-context.bin"
SAMPLE_STRIDE = 12
BASE = 65536
SEED = 834978
HAN = re.compile(r"[一-鿿]+")


def read_count_tables():
    data = MODEL.read_bytes()
    magic, length, bigrams, trigrams = unpack_from(">4sIII", data)
    if magic != b"ZH01":
        raise ValueError("Expected the established wiki-context.bin format")
    start = 16 + length
    triple_start = start + bigrams * 5
    if triple_start + trigrams * 7 != len(data):
        raise ValueError("Invalid frequency table length")
    groups = {c: group for group in json.loads(data[16:start]).values() for c in group}
    pairs = {int.from_bytes(data[i:i + 4], "big"): data[i + 4]
             for i in range(start, triple_start, 5)}
    triples = {int.from_bytes(data[i:i + 6], "big"): data[i + 6]
               for i in range(triple_start, len(data), 7)}
    return groups, pairs, triples


def training_evidence(groups, pairs, triples, rng):
    unigram, exact_pairs, exact_triples = (Counter() for _ in range(3))
    if EXPANDED:
        # Exact counts are saved in the packed tables' key order for leave-one-out training.
        unigram = np.load(CORPUS.parent / "counts-1.npy").tolist()
        exact_pairs = dict(zip(pairs, np.load(CORPUS.parent / "counts-2.npy").tolist(), strict=True))
        exact_triples = dict(zip(triples, np.load(CORPUS.parent / "counts-3.npy").tolist(), strict=True))
    samples = []
    train_count = 0
    with read_rows(CORPUS) as corpus:
        for line in corpus:
            split, _, sentence = line.rstrip("\n").split("\t", 2)
            if split != "train":
                continue
            train_count += 1
            if EXPANDED and train_count % SAMPLE_STRIDE:
                continue
            runs = HAN.findall(sentence)
            if not EXPANDED:
                for run in runs:
                    codes = tuple(map(ord, run))
                    unigram.update(codes)
                    for left, right in zip(codes, codes[1:]):
                        key = left * BASE + right
                        if key in pairs:
                            exact_pairs[key] += 1
                    for left, center, right in zip(codes, codes[1:], codes[2:]):
                        key = (left * BASE + center) * BASE + right
                        if key in triples:
                            exact_triples[key] += 1
            if train_count % SAMPLE_STRIDE == 0:
                options = [(run, i) for run in runs for i in range(1, len(run) - 1) if run[i] in groups]
                if options:
                    samples.append(rng.choice(options))
    return train_count, samples, unigram, exact_pairs, exact_triples


def quantize(count):
    return min(255, round(16 * math.log2(count + 1)))


def encode(counts):
    left, right, outer_left, center, outer_right = counts
    return (
        *(x / 16 for x in counts),
        min(left, right) / 16,
        max(outer_left, center, outer_right) / 16,
        int(left > 0 and right > 0),
        sum(x > 0 for x in counts[2:]),
    )


def comparisons(samples, groups, pairs, triples, unigram, exact_pairs, exact_triples, rng):
    examples, labels = [], []
    min_pair, min_triple = min(pairs.values()), min(triples.values())
    frequencies = {character: quantize(unigram[ord(character)]) for character in sorted(groups)}

    def pick(counts, exact, key, minimum, leave_out):
        if key not in counts:
            return 0
        if not leave_out:
            return counts[key]
        adjusted = quantize(exact[key] - 1)
        return adjusted if adjusted >= minimum else 0

    for run, i in samples:
        correct = run[i]
        left, right = ord(run[i - 1]), ord(run[i + 1])
        outer_left = ord(run[i - 2]) if i >= 2 else 0
        outer_right = ord(run[i + 2]) if i + 2 < len(run) else 0
        group = groups[correct]
        evidence = {}
        for character in group:
            code = ord(character)
            # The target instance helped create the count tables. Remove it in
            # these supervised features to match inference on unseen sentences.
            leave_out = character == correct
            evidence[character] = (
                pick(pairs, exact_pairs, left * BASE + code, min_pair, leave_out),
                pick(pairs, exact_pairs, code * BASE + right, min_pair, leave_out),
                pick(triples, exact_triples, (outer_left * BASE + left) * BASE + code, min_triple, leave_out),
                pick(triples, exact_triples, (left * BASE + code) * BASE + right, min_triple, leave_out),
                pick(triples, exact_triples, (code * BASE + right) * BASE + outer_right, min_triple, leave_out),
            )
        source_choices = [character for character in group[:7] if character != correct][:6]
        corrupted = rng.choice(source_choices)
        ordered = sorted(group, key=lambda c: (max(evidence[c][2:]), min(evidence[c][:2])), reverse=True)
        for original in (correct, corrupted):
            alternatives = [c for c in ordered if c != original]
            candidates = alternatives[:4]
            if original == corrupted and correct not in candidates:
                candidates.append(correct)
            for candidate in candidates:
                counts = evidence[candidate]
                if not any(counts[2:]) and not all(counts[:2]):
                    continue
                examples.append((
                    *encode(evidence[original]), *encode(counts),
                    frequencies[candidate] / 16, frequencies[original] / 16,
                    int(counts[3] > 0 and min(counts[:2]) > 0),
                ))
                labels.append(candidate == correct)
    return np.asarray(examples, dtype=np.float32), np.asarray(labels, dtype=np.float32), frequencies


def fit(features, labels):
    mean = features.mean(axis=0)
    scale = np.maximum(features.std(axis=0), 0.1)
    normalized = (features - mean) / scale
    weights = np.zeros(features.shape[1], dtype=np.float32)
    intercept = np.float32(-2)
    for _ in range(260):
        logits = (normalized @ weights + intercept).clip(-25, 25)
        error = 1 / (1 + np.exp(-logits)) - labels
        weights -= 0.5 * (normalized.T @ error / len(error) + 0.003 * weights)
        intercept -= 0.5 * error.mean()
    weights /= scale
    return weights, float(intercept - mean @ weights)


def main():
    report = "model/expanded/zh-corpus.json" if EXPANDED else "model/wiki/corpus-report.json"
    if PUBLIC:
        report = "model/public/combined.json"
    elif LEGAL:
        report = "model/legal/combined.json"
    elif EXAMS:
        report = "model/exams/combined.json"
    elif TAIWAN:
        report = "model/taiwan/combined.json"
    expected = json.loads((ROOT / report).read_text())
    actual_hash = checksum(CORPUS)
    if actual_hash != expected["sha256"]:
        raise ValueError(f"Corpus does not match the established split: {actual_hash}")
    groups, pairs, triples = read_count_tables()
    rng = random.Random(SEED)
    train_count, samples, unigram, exact_pairs, exact_triples = training_evidence(groups, pairs, triples, rng)
    if train_count != expected["counts"]["train"]:
        raise ValueError(f"Incorrect training row count: {train_count}")
    features, labels, frequencies = comparisons(samples, groups, pairs, triples, unigram, exact_pairs, exact_triples, rng)
    weights, intercept = fit(features, labels)
    payload = {
        "weights": [round(float(weight), 7) for weight in weights],
        "intercept": round(intercept, 7),
        # The development calibration sets the operating point separately.
        "minimumScore": 0,
        "minimumMargin": 0,
        "frequencies": frequencies,
    }
    OUTPUT.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(json.dumps({"trainSentences": train_count, "sampledSpans": len(samples),
                      "examples": len(features), "positiveExamples": int(labels.sum()),
                      "coefficientCount": len(weights) + 1, "seed": SEED}, indent=2))


if __name__ == "__main__":
    main()
