"""Construct reviewable synthetic keyboard cases from article-disjoint splits."""
from collections import Counter
import gzip
import hashlib
import heapq
import os
import json
from pathlib import Path
import random
import re

ROOT = Path(__file__).resolve().parents[2]
WORK = ROOT / "model/.corpus"
HAN = re.compile("[一-鿿]+")
EXPANDED = os.environ.get("GRAMMEND_EXPANDED") == "1"
TARGETS = {"train": 4800 if EXPANDED else 2400, "dev": 720, "test": 1440}
LENGTHS = [2, 3, 4, 6, 8, 12]
STYLES = ["marked", "joined", "unmarked"]


def dictionary():
    words = {}
    path = ROOT / "src/data/mcbopomofo.generated.txt"
    for row in path.read_text().splitlines():
        if row.startswith("#"):
            continue
        keys, text, count = row.split("|")
        syllables = keys.split()
        if len(syllables) != len(text):
            continue
        current = words.get(text)
        if current is None or int(count) > current[1]:
            words[text] = (syllables, int(count))
    return words


def readings(run, words):
    syllables = []
    start = 0
    while start < len(run):
        for end in range(min(len(run), start + 8), start, -1):
            entry = words.get(run[start:end])
            if entry is not None:
                syllables.extend(entry[0])
                start = end
                break
        else:
            return []
    return syllables


def keys_for(style, syllables):
    if style == "marked":
        return " ".join(syllables)
    if style == "joined":
        return "".join(syllables)
    return "".join(key.rstrip("3467") for key in syllables)


def main():
    rng = random.Random(640721)
    words = dictionary()
    # Retain a deterministic random sample per split and stratum rather than
    # preferring early pages in the downloaded shards.
    pools = {split: [[] for _ in range(18)] for split in TARGETS}
    cap = 4 * max(TARGETS.values())
    directory = WORK / "expanded" if EXPANDED else WORK
    with gzip.open(directory / "sentences.tsv.gz", "rt") as corpus:
        for row in corpus:
            split, article, text = row.rstrip("\n").split("\t", 2)
            runs = [run for run in HAN.findall(text) if len(run) >= 2]
            if not runs:
                continue
            run = rng.choice(runs)
            length = rng.choice([n for n in LENGTHS if n <= len(run)])
            start = rng.randrange(len(run) - length + 1)
            style = rng.choice(STYLES)
            bucket = pools[split][LENGTHS.index(length) * len(STYLES) + STYLES.index(style)]
            priority = rng.getrandbits(32)
            if len(bucket) < cap or priority < -bucket[0][0]:
                item = (-priority, article, run, start, length, style)
                if len(bucket) == cap:
                    heapq.heapreplace(bucket, item)
                else:
                    heapq.heappush(bucket, item)

    # Choose the independent test items first; exclude identical text+input
    # from dev and train even when a phrase appears in different articles.
    seen = set()
    previous_dir = os.environ.get("ZHUYIN_EXCLUDE_CASES")
    if previous_dir:
        for split in TARGETS:
            for row in (Path(previous_dir) / f"zhuyin-{split}.jsonl").read_text().splitlines():
                _, _, keys, _, target, _ = json.loads(row)
                seen.add((keys, target))
    metrics = {}
    for split in ("test", "dev", "train"):
        counts = Counter()
        destination = directory / f"zhuyin-{split}.jsonl"
        with destination.open("w") as out:
            for i, bucket in enumerate(pools[split]):
                goal = (TARGETS[split] + i) // len(pools[split])
                accepted = 0
                for _, article, run, start, length, style in sorted(bucket, reverse=True):
                    end = start + length
                    syllables = readings(run, words)
                    if not syllables:
                        continue
                    target = run[start:end]
                    keys = keys_for(style, syllables[start:end])
                    key = (keys, target)
                    if key in seen:
                        continue
                    seen.add(key)
                    case = [article, run[max(0, start - 2):start], keys, run[end:end + 2], target, style]
                    out.write(json.dumps(case, ensure_ascii=False) + "\n")
                    counts[style] += 1
                    accepted += 1
                    if accepted >= goal:
                        break
                if accepted < goal:
                    raise ValueError(f"Insufficient cases for {split} stratum {i}")
        metrics[split] = {"styles": dict(counts), "sha256": hashlib.sha256(destination.read_bytes()).hexdigest()}
    print(json.dumps(metrics, indent=2))


if __name__ == "__main__":
    main()
