"""Collect unlabelled English sentences from a pinned Wikimedia bulk snapshot."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys

REVISION = "ad5752b5e625abfcdeefe5ae0ad2c3721c4b2619"
DATASET = f"https://huggingface.co/datasets/wikimedia/wikipedia/resolve/{REVISION}/20231101.en"
SHARDS = {
    22: "50ba80435bf2fd0b818533a1ca3118454a3ae275dc2250e0b68dc852dd03f3d2",
    28: "10589a39188af404fa458da252df7dcf22c6f6395a1501d9243ef56ce4c3c148",
    35: "460ab2f5a2da091e310d0f86c461a73f22b189f22ac7115e4708a5da9baf4d1c",
}
SENTENCE_END = re.compile(r"(?<=[.!?])\s+|\n+")
PLAIN_PROSE = re.compile(r"""[A-Za-z][A-Za-z '"(),;:!?-]{30,239}[.!?]""")
FOCUS = {
    "tense": re.compile(r"\b(?:yesterday|tomorrow|ago|(?:last|next) (?:week|month|year)|used to)\b", re.I),
    "aspect": re.compile(r"\b(?:has|have|had|am|is|are|was|were|been)\b", re.I),
    "agreement": re.compile(r"\b(?:each|every|either|neither|there (?:is|are)|(?:he|she|it|they) (?:has|have|does|do))\b", re.I),
    "verb_form": re.compile(r"\b(?:to|can|could|should|would|must|did|does)\b", re.I),
}


def matches_digest(path, expected):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest() == expected


def acquire(shard, cache, parquet):
    filename = f"train-{shard:05d}-of-00041.parquet"
    url = f"{DATASET}/{filename}?download=true"
    checksum = SHARDS[shard]
    path = parquet or cache / filename
    if path.exists() and matches_digest(path, checksum):
        return path
    if parquet:
        raise ValueError(f"Cached parquet is missing or does not match the pinned SHA-256 for shard {shard}")
    cache.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".part")
    subprocess.run(["curl", "--fail", "--silent", "--show-error", "--location",
                    "--retry", "3", "--max-time", "300", url, "--output", str(temporary)], check=True)
    if not matches_digest(temporary, checksum):
        raise ValueError(f"SHA-256 mismatch for {filename}")
    temporary.replace(path)
    return path


def collect(parquet, args):
    seen = set()
    for batch in parquet.iter_batches(batch_size=128, columns=["id", "text"]):
        for row in batch.to_pylist():
            page_id = row["id"]
            if not page_id or not page_id.isascii() or not page_id.isdecimal():
                continue
            page_key = hashlib.sha256(page_id.encode("ascii")).digest()
            if int.from_bytes(page_key[:8], "big") % args.partitions != args.partition:
                continue
            count = 0
            for fragment in SENTENCE_END.split(row["text"] or ""):
                sentence = " ".join(fragment.replace("’", "'").split())
                if not PLAIN_PROSE.fullmatch(sentence) or not 7 <= len(sentence.split()) <= 36:
                    continue
                hints = [category for category, cue in FOCUS.items() if cue.search(sentence)]
                if args.focus != "any" and args.focus not in hints:
                    continue
                normalized = sentence.casefold().encode("utf-8")
                identity = hashlib.sha256(normalized).hexdigest()
                if identity in seen:
                    continue
                seen.add(identity)
                yield {
                    "stage": "unreviewed",
                    "candidate_id": f"wiki-en-{page_id}-{identity[:16]}",
                    "text": sentence,
                    "focus_hints": hints,
                    "source": {
                        "provider": "wikipedia",
                        "group": f"wikipedia:en:{page_id}",
                        "license": "CC-BY-SA-3.0",
                        "url": f"https://en.wikipedia.org/?curid={page_id}",
                        "snapshot": f"wikimedia/wikipedia@{REVISION}/20231101.en/shard-{args.shard}",
                    },
                }
                count += 1
                if count >= args.per_article:
                    break


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--shard", type=int, choices=SHARDS, default=22)
    parser.add_argument("--focus", choices=["any", *FOCUS], default="any")
    parser.add_argument("--limit", type=int, default=500)
    parser.add_argument("--per-article", type=int, default=12)
    parser.add_argument("--partitions", type=int, default=1)
    parser.add_argument("--partition", type=int, default=0)
    parser.add_argument("--cache", type=Path, default=Path(".local/wiki-cache"))
    parser.add_argument("--parquet", type=Path, help="Use a local copy and check its pinned hash")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    if args.limit <= 0 or args.per_article <= 0 or not 0 <= args.partition < args.partitions:
        parser.error("Limit and per-article cap must be positive and partition must be in range")
    if args.out.exists():
        parser.error("Output already exists")
    try:
        from pyarrow.parquet import ParquetFile
    except ImportError:
        parser.error("Install requirements-collector.txt first")
    try:
        path = acquire(args.shard, args.cache, args.parquet)
        args.out.parent.mkdir(parents=True, exist_ok=True)
        count = 0
        with args.out.open("x", encoding="utf-8", newline="\n") as out:
            for record in collect(ParquetFile(path), args):
                out.write(json.dumps(record, ensure_ascii=False) + "\n")
                count += 1
                if count >= args.limit:
                    break
        print(json.dumps({"candidates": count, "requested": args.limit, "path": str(args.out),
                          "shard": args.shard, "partition": args.partition, "partitions": args.partitions}))
        return 0 if count == args.limit else 1
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        print(error, file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
