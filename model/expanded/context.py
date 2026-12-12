"""Fit packed Mandarin and Zhuyin tables with bounded-memory array operations."""
import gzip
import hashlib
import json
import os
from pathlib import Path
import struct
import sys

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "model/wiki"))
from train import build_readings, DATA, HAN_RUN

from corpus_parts import checksum, read_rows

PUBLIC = os.environ.get("GRAMMEND_PUBLIC") == "1"
LEGAL = PUBLIC or os.environ.get("GRAMMEND_LEGAL") == "1"
EXAMS = LEGAL or os.environ.get("GRAMMEND_EXAMS") == "1"
TAIWAN = os.environ.get("GRAMMEND_TAIWAN") == "1"
RUN = "public" if PUBLIC else "legal" if LEGAL else "exams" if EXAMS else "taiwan" if TAIWAN else "expanded"
WORK = ROOT / "model/.corpus" / RUN
if TAIWAN or EXAMS:
    WORK /= "combined"


def characters():
    report = json.loads((WORK / "corpus.json").read_text())
    corpus = WORK / "sentences.tsv.gz"
    if checksum(corpus) != report["sha256"]:
        raise ValueError("Corpus fingerprint mismatch")
    result = bytearray()
    training = 0
    with read_rows(corpus) as source:
        for line in source:
            if line.startswith("train\t"):
                runs = HAN_RUN.findall(line.split("\t", 2)[2])
                result.extend(("\0".join(runs) + "\0").encode("utf-16le"))
                training += 1
    if training != report["counts"]["train"]:
        raise ValueError("Incomplete corpus")
    return np.frombuffer(result, dtype="<u2"), training


def packed(chars, width, limit):
    # Zero separates runs so a window can never span punctuation or a row boundary.
    size = len(chars) - width + 1
    keys = np.zeros(size, dtype=np.uint64)
    valid = np.ones(size, dtype=bool)
    for offset in range(width):
        current = chars[offset:offset + size]
        valid &= current != 0
        keys <<= 16
        keys |= current
    keys = keys[valid]
    del valid
    keys.sort()
    boundaries = np.flatnonzero(keys[1:] != keys[:-1]) + 1
    counts = np.diff(boundaries, prepend=0, append=len(keys))
    first = np.concatenate(([0], boundaries))
    del boundaries
    # Keep ties in ascending key order, as in the original heap-based trainer.
    threshold = max(2, int(np.partition(counts, -limit)[-limit]))
    higher = np.flatnonzero(counts > threshold)
    tied = np.flatnonzero(counts == threshold)[:limit - len(higher)]
    selected = np.sort(np.concatenate([higher, tied]))
    rows = np.empty(len(selected), dtype=[("key", ">u8"), ("freq", "u1")])
    rows["key"] = keys[first[selected]]
    if width in (2, 3):
        np.save(WORK / f"counts-{width}.npy", counts[selected])
    rows["freq"] = np.minimum(255, np.rint(16 * np.log2(counts[selected] + 1)))
    return rows.view(np.uint8).reshape(-1, 9)[:, 8 - width * 2:].tobytes(), len(rows)


def main():
    chars, training = characters()
    unigrams = np.bincount(chars, minlength=65536)
    np.save(WORK / "counts-1.npy", unigrams)
    _, groups = build_readings(unigrams)
    lookup = json.dumps(groups, ensure_ascii=False, separators=(",", ":")).encode()
    pairs, n2 = packed(chars, 2, 650_000 if EXAMS else 420_000)
    triples, n3 = packed(chars, 3, 2_400_000 if EXAMS else 1_200_000)
    fourgrams, n4 = packed(chars, 4, 1_200_000 if EXAMS else 420_000)
    tables = {
        "wiki-context.bin": struct.pack(">4sIII", b"ZH01", len(lookup), n2, n3) + lookup + pairs + triples,
        "zhuyin-fourgrams.bin": struct.pack(">4sI", b"ZY41", n4) + fourgrams,
    }
    report = dict(training=training, pairs=n2, triples=n3, fourgrams=n4)
    for name, table in tables.items():
        (DATA / name).write_bytes(table)
        report[name] = dict(bytes=len(table), sha256=hashlib.sha256(table).hexdigest())
    (ROOT / "model" / RUN / "context.json").write_text(json.dumps(report, indent=2) + "\n")
    (ROOT / "public/wiki-context-articles.txt.gz").write_bytes(
        gzip.compress((WORK / "articles.txt").read_bytes(), mtime=0))
    print(report, flush=True)


if __name__ == "__main__":
    main()
