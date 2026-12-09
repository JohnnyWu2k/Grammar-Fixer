"""Acquire a pinned Wikimedia snapshot and prepare deduplicated sentence splits."""
import argparse
from collections import Counter
import gzip
import hashlib
import json
from pathlib import Path
import re
import subprocess

from opencc import OpenCC
from pyarrow.parquet import ParquetFile

ROOT = Path(__file__).resolve().parents[2]
WORK = ROOT / "model/.corpus"
REVISION = "5428a5d9ebb8d68732fc1227ebc5e8d5cec28592"
BASE = f"https://huggingface.co/datasets/wikimedia/wikipedia/resolve/{REVISION}/20231101.zh"
SHARDS = {
    1: "038b08e5aae38b5a1671794cee3fa0d4952c0d00fa0890a903d2de3f3fe5f703",
    2: "ec8f6c0dd1418b8fcd454278fb4f2bc7cd0ce8312f29c80b672533942601338f",
    4: "415a5cd235a359a009c6bd6d488c3d9ee81ed3220b9f33fd04214558bc5150cd",
}
SENTENCES = re.compile(r"[。？！!?；;\n]+")
CHINESE = re.compile(r"[一-鿿，、：、「」『』（）《》 ]{12,120}")
HAN = re.compile(r"[一-鿿]")


def digest(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def download(index, checksum):
    name = f"train-{index:05d}-of-00006.parquet"
    path = WORK / name
    if path.exists() and digest(path) == checksum:
        return path
    partial = path.with_suffix(".part")
    subprocess.run(["curl", "--fail", "--silent", "--show-error", "--location",
                    "--retry", "3", "--max-time", "240", f"{BASE}/{name}?download=true",
                    "--output", str(partial)], check=True)
    if digest(partial) != checksum:
        raise ValueError(f"SHA-256 mismatch: {name}")
    partial.replace(path)
    return path


def collect(target):
    WORK.mkdir(exist_ok=True)
    paths = [download(index, checksum) for index, checksum in SHARDS.items()]
    converter = OpenCC("s2twp")
    seen = set()
    counts = Counter()
    articles = set()
    totals_by_shard = {}
    partial = WORK / "sentences.part"
    with partial.open("wb") as raw, gzip.GzipFile(fileobj=raw, mode="wb", mtime=0) as out:
        for index, path in enumerate(paths):
            quota = target * (index + 1) // len(paths)
            initial = counts["train"]
            for batch in ParquetFile(path).iter_batches(batch_size=256, columns=["id", "text"]):
                for row in batch.to_pylist():
                    article = row["id"]
                    bucket = int.from_bytes(hashlib.blake2s(article.encode(), digest_size=4).digest()) % 20
                    split = "test" if bucket == 0 else "dev" if bucket == 1 else "train"
                    if counts[split] >= (quota if split == "train" else max(1000, target // 50)):
                        continue
                    # Cap prolific articles and omit lists, identifiers, foreign-language fragments.
                    accepted = 0
                    for fragment in SENTENCES.split(row["text"]):
                        original = fragment.strip()
                        if not CHINESE.fullmatch(original) or len(HAN.findall(original)) < 12:
                            continue
                        sentence = converter.convert(original).replace(" ", "")
                        fingerprint = hashlib.blake2b(sentence.encode(), digest_size=16).digest()
                        if fingerprint in seen:
                            continue
                        seen.add(fingerprint)
                        out.write((f"{split}\t{article}\t{sentence}\n").encode())
                        counts[split] += 1
                        accepted += 1
                        if split == "train":
                            articles.add(int(article))
                        if accepted == 18 or counts[split] >= (quota if split == "train" else max(1000, target // 50)):
                            break
                if counts["train"] >= quota:
                    break
            totals_by_shard[path.name] = counts["train"] - initial
    if counts["train"] != target:
        raise RuntimeError(f"Only {counts['train']:,} training sentences available")
    partial.replace(WORK / "sentences.tsv.gz")
    (WORK / "articles.txt").write_text("".join(f"{article}\n" for article in sorted(articles)))
    result = {"snapshot": REVISION, "counts": dict(counts), "trainingArticles": len(articles),
              "trainingPerShard": totals_by_shard, "sha256": digest(WORK / "sentences.tsv.gz")}
    (WORK / "corpus.json").write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--train", type=int, default=500_000)
    args = parser.parse_args()
    if args.train < 1:
        parser.error("--train must be positive")
    collect(args.train)
