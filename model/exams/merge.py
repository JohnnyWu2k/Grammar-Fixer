"""Keep the established splits intact and append the exam corpus as a gzip member."""
import gzip
import hashlib
import json
from pathlib import Path
import shutil

HERE = Path(__file__).resolve().parent
CACHE = HERE.parent / ".corpus"
WORK = CACHE / "exams"
merged = WORK / "combined"
merged.mkdir(exist_ok=True)
previous = CACHE / "taiwan/combined"
base = json.loads((HERE.parent / "taiwan/combined.json").read_text())
extra = json.loads((HERE / "zh.json").read_text())
target = merged / "sentences.tsv.gz"
with target.open("wb") as out:
    for directory, summary in [(previous, base), (WORK / "zh", extra)]:
        with (directory / "sentences.tsv.gz").open("rb") as source:
            if hashlib.file_digest(source, "sha256").hexdigest() != summary["sha256"]:
                raise ValueError(f"Wrong source in {directory}")
            source.seek(0)
            shutil.copyfileobj(source, out)
with target.open("rb") as f:
    summary = dict(counts={k: v + extra["counts"].get(k, 0) for k, v in base["counts"].items()},
                   sha256=hashlib.file_digest(f, "sha256").hexdigest())
for folder, filename in [(merged, "corpus.json"), (HERE, "combined.json")]:
    (folder / filename).write_text(json.dumps(summary, indent=2) + "\n")
(merged / "articles.txt").write_bytes((previous / "articles.txt").read_bytes() + (WORK / "zh/articles.txt").read_bytes())
english_ids = b"".join((CACHE / filename).read_bytes() for filename in (
    "expanded/english/all-articles.txt", "taiwan/en/articles.txt", "exams/en/articles.txt"))
(HERE.parents[1] / "public/english-context-articles.txt.gz").write_bytes(gzip.compress(english_ids, mtime=0))
