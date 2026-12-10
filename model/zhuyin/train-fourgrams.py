"""Train a packed four-character frequency table on the frozen train partition."""
from collections import Counter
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
RUN = re.compile("[一-鿿]+")
LIMIT = 180_000


def main():
    counts = Counter()
    training_rows = 0
    with gzip.open(WORK / "sentences.tsv.gz", "rt") as source:
        for line in source:
            split, _, text = line.split("\t", 2)
            if split != "train":
                continue
            training_rows += 1
            for run in RUN.findall(text):
                codes = list(map(ord, run))
                counts.update((a << 48) | (b << 32) | (c << 16) | d
                              for a, b, c, d in zip(codes, codes[1:], codes[2:], codes[3:]))
    if training_rows != 500_000:
        raise ValueError(f"Expected 500,000 training rows, read {training_rows}")
    most_frequent = heapq.nlargest(LIMIT, ((k, v) for k, v in counts.items() if v >= 2),
                                 key=lambda pair: (pair[1], -pair[0]))
    result = bytearray(struct.pack(">4sI", b"ZY41", len(most_frequent)))
    for key, count in sorted(most_frequent):
        result.extend(struct.pack(">QB", key, min(255, round(16 * math.log2(count + 1)))))
    asset = ROOT / "src/data/zhuyin-fourgrams.bin"
    asset.write_bytes(result)
    print(json.dumps({"trainRows": training_rows, "entries": len(most_frequent), "bytes": len(result),
                      "sha256": hashlib.sha256(result).hexdigest()}))


if __name__ == "__main__":
    main()
