"""Combine Mandarin training rows while preserving the previous evaluation and source indexes."""
import gzip
import hashlib
import json
from pathlib import Path
import shutil

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
CACHE = ROOT / "model/.corpus"
WORK = CACHE / "taiwan"
merged = WORK / "combined"
merged.mkdir(exist_ok=True)
previous = CACHE / "expanded"
base = json.loads((HERE.parent / "expanded/zh-corpus.json").read_text())
extra = json.loads((HERE / "zh.json").read_text())
tmp = merged / "partial.gz"
with tmp.open("wb") as out:
    for directory, summary in [(previous, base), (WORK / "zh", extra)]:
        with (directory / "sentences.tsv.gz").open("rb") as source:
            if hashlib.file_digest(source, "sha256").hexdigest() != summary["sha256"]:
                raise ValueError(f"Wrong source in {directory}")
            source.seek(0)
            shutil.copyfileobj(source, out)
tmp.replace(merged / "sentences.tsv.gz")
with (merged / "sentences.tsv.gz").open("rb") as f:
    summary = dict(counts={k: v + extra["counts"][k] for k, v in base["counts"].items()},
                   sha256=hashlib.file_digest(f, "sha256").hexdigest())
(merged / "corpus.json").write_text(json.dumps(summary, indent=2) + "\n")
(HERE / "combined.json").write_text(json.dumps(summary, indent=2) + "\n")
(merged / "articles.txt").write_bytes((previous / "articles.txt").read_bytes() + (WORK / "zh/articles.txt").read_bytes())

# The English continuation uses the existing vocabulary and adds new articles.
english_ids = (previous / "english/all-articles.txt").read_bytes() + (WORK / "en/articles.txt").read_bytes()
(ROOT / "public/english-context-articles.txt.gz").write_bytes(gzip.compress(english_ids, mtime=0))
