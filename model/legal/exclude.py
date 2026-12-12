"""Index every earlier Chinese split before filtering official sources."""
from pathlib import Path
import gzip
import sys

HERE = Path(__file__).resolve().parent
CACHE = HERE.parent / ".corpus"
sys.path.insert(0, str(HERE.parent / "fresh"))
from prepare import fingerprint

seen = set()
for directory in [Path(sys.argv[1]) / "model/.corpus", CACHE / "exams/combined"]:
    with gzip.open(directory / "sentences.tsv.gz", "rt") as source:
        seen.update(fingerprint(row.split("\t", 2)[2]) for row in source)
with (CACHE / "legal/previous.bin").open("wb") as f:
    f.writelines(seen)
print(len(seen))
