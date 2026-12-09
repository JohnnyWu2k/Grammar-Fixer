"""Train a character n-gram frequency model for tone-matched proofreading."""
from collections import Counter, defaultdict
import gzip
import hashlib
import heapq
import json
import math
from pathlib import Path
import re
import struct

ROOT = Path(__file__).resolve().parents[2]
WORK = ROOT / "model/.corpus"
DATA = ROOT / "src/data"
HAN_RUN = re.compile("[一-鿿]+")


def fit():
    unigram, bigram, trigram = (Counter() for _ in range(3))
    training = 0
    with gzip.open(WORK / "sentences.tsv.gz", "rt") as corpus:
        for row in corpus:
            split, _, text = row.split("\t", 2)
            if split != "train":
                continue
            training += 1
            for run in HAN_RUN.findall(text):
                codes = list(map(ord, run))
                unigram.update(codes)
                bigram.update((a << 16) | b for a, b in zip(codes, codes[1:]))
                trigram.update((a << 32) | (b << 16) | c for a, b, c in zip(codes, codes[1:], codes[2:]))
    expected = json.loads((WORK / "corpus.json").read_text())["counts"]["train"]
    if training != expected:
        raise ValueError(f"Expected {expected} distinct training sentences, read {training}")
    return unigram, bigram, trigram, training


def build_readings(unigram):
    readings = defaultdict(set)
    for line in (DATA / "mcbopomofo.generated.txt").read_text().splitlines():
        if line.startswith("#"):
            continue
        keys, word, _ = line.split("|")
        if len(word) == 1 and HAN_RUN.fullmatch(word) and " " not in keys:
            readings[word].add(keys)
    groups = defaultdict(list)
    # Keep all readings for diagnostics. Abstain on polyphonic characters at inference.
    for word, keys in readings.items():
        if len(keys) == 1 and unigram[ord(word)] >= 12:
            groups[next(iter(keys))].append(word)
    groups = {keys: "".join(sorted(words, key=lambda c: (-unigram[ord(c)], c)))
              for keys, words in sorted(groups.items()) if len(words) > 1}
    return readings, groups


def frequent(counter, max_rows, minimum):
    return sorted(heapq.nlargest(
        max_rows, (pair for pair in counter.items() if pair[1] >= minimum),
        key=lambda pair: (pair[1], -pair[0])))


def encode_rows(rows, key_size):
    buffer = bytearray()
    for key, frequency in rows:
        buffer.extend(key.to_bytes(key_size, "big"))
        buffer.append(min(255, round(16 * math.log2(frequency + 1))))
    return buffer


def main():
    unigram, bigram, trigram, training = fit()
    readings, groups = build_readings(unigram)
    lookup = json.dumps(groups, ensure_ascii=False, separators=(",", ":")).encode()
    pairs = frequent(bigram, 180_000, 2)
    triples = frequent(trigram, 420_000, 2)
    # Big-endian. Keys pack 2 or 3 consecutive BMP characters; values store log counts.
    model = b"ZH01" + struct.pack(">III", len(lookup), len(pairs), len(triples)) + lookup
    model += encode_rows(pairs, 4) + encode_rows(triples, 6)
    destination = DATA / "wiki-context.bin"
    temporary = destination.with_suffix(".part")
    temporary.write_bytes(model)
    temporary.replace(destination)

    # The wiki's stable page IDs link each source to its contributor history.
    source_file = ROOT / "public/wiki-context-articles.txt.gz"
    source_file.write_bytes(gzip.compress((WORK / "articles.txt").read_bytes(), mtime=0))
    print(json.dumps({"trainingSentences": training, "readingCharacters": len(readings),
        "toneGroups": len(groups), "candidateCharacters": sum(map(len, groups.values())),
        "bigrams": len(pairs), "trigrams": len(triples), "bytes": len(model),
        "sha256": hashlib.sha256(model).hexdigest()}, indent=2))


if __name__ == "__main__":
    main()
