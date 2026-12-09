"""Acquire and deduplicate English Wikipedia sentences for joint correction training."""
import argparse
from collections import Counter
import gzip
import hashlib
import json
from pathlib import Path
import re
import subprocess

from pyarrow.parquet import ParquetFile

ROOT = Path(__file__).resolve().parents[2]
WORK = ROOT / "model/.corpus/english"
REVISION = "ad5752b5e625abfcdeefe5ae0ad2c3721c4b2619"
BASE = f"https://huggingface.co/datasets/wikimedia/wikipedia/resolve/{REVISION}/20231101.en"
SHARDS = {
    22: "50ba80435bf2fd0b818533a1ca3118454a3ae275dc2250e0b68dc852dd03f3d2",
    28: "10589a39188af404fa458da252df7dcf22c6f6395a1501d9243ef56ce4c3c148",
    35: "460ab2f5a2da091e310d0f86c461a73f22b189f22ac7115e4708a5da9baf4d1c",
}
SENTENCES = re.compile(r"(?<=[.!?])\s+|\n+")
TOKEN = re.compile(r"[A-Za-z]+(?:'[A-Za-z]+)*")
PROSE = re.compile(r"""[A-Za-z]["'A-Za-z ,:;.!?()-]{36,260}""")
WORD = re.compile(r"[a-z]{6,18}")


def digest(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def download(index, checksum):
    name = f"train-{index:05d}-of-00041.parquet"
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
    WORK.mkdir(parents=True, exist_ok=True)
    inputs = json.loads(subprocess.check_output(["bun", "model/english/inputs.ts"], cwd=ROOT))
    forms = {word for family in inputs["verbs"] for word in family}
    spellable = {word for word in inputs["vocabulary"] if WORD.fullmatch(word)}
    counts = Counter()
    seen = set()
    articles = set()
    totals_by_shard = {}
    partial = WORK / "sentences.part"
    with partial.open("wb") as raw, gzip.GzipFile(fileobj=raw, mode="wb", filename="", mtime=0) as out:
        for part, (index, checksum) in enumerate(SHARDS.items(), start=1):
            path = download(index, checksum)
            quota = target * part // len(SHARDS)
            initial = counts["train"]
            for batch in ParquetFile(path).iter_batches(batch_size=256, columns=["id", "text"]):
                for row in batch.to_pylist():
                    article = row["id"]
                    bucket = int.from_bytes(hashlib.blake2s(article.encode(), digest_size=4).digest()) % 20
                    split = "test" if bucket == 0 else "dev" if bucket == 1 else "train"
                    limit = quota if split == "train" else 5000 * part
                    if counts[split] >= limit:
                        continue
                    accepted = 0
                    for fragment in SENTENCES.split(row["text"] or ""):
                        sentence = " ".join(fragment.strip().replace("’", "'").split())
                        if not PROSE.fullmatch(sentence) or sentence[-1] not in ".!?":
                            continue
                        tokens = TOKEN.findall(sentence.lower())
                        if not (8 <= len(tokens) <= 38) or not forms.intersection(tokens) or not spellable.intersection(tokens):
                            continue
                        fingerprint = hashlib.blake2b(" ".join(tokens).encode(), digest_size=16).digest()
                        if fingerprint in seen:
                            continue
                        seen.add(fingerprint)
                        out.write(f"{split}\t{article}\t{sentence}\n".encode())
                        counts[split] += 1
                        accepted += 1
                        if split == "train":
                            articles.add(int(article))
                        if accepted == 24 or counts[split] >= limit:
                            break
                if counts["train"] >= quota and min(counts["dev"], counts["test"]) >= 5000 * part:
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
    parser.add_argument("--train", type=int, default=1_000_000)
    args = parser.parse_args()
    if args.train <= 0:
        parser.error("--train must be positive")
    collect(args.train)
