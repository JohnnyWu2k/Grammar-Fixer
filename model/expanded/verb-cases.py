"""Sample independent training examples for the English confidence head."""
import gzip
import json
from pathlib import Path
import random
import sys

from expand import ROOT, digest, generate, fingerprint

sys.path.insert(0, str(ROOT / "model/english"))
from training_data import inputs, corruption, segments

raw, baseline = map(Path, sys.argv[1:])
work = ROOT / "model/.corpus/expanded/english"
seen = set()
for path in [baseline / "model/.corpus/english", ROOT / "model/.corpus/english", work]:
    with gzip.open(path / "sentences.tsv.gz", "rt") as f:
        seen.update(fingerprint(line.split("\t", 2)[2]) for line in f)
for line in (ROOT / "model/english/handwritten.jsonl").read_text().splitlines():
    seen.update(fingerprint(s) for s in json.loads(line)[1:])

vocab, forms = inputs()
rng = random.Random(31954)
ids = set((work / "articles.txt").read_text().splitlines())
source = work / "confidence.jsonl"
with source.open("w") as output:
    for article, text in generate(raw, "en", seen, 120_000):
        _, _, original, wrong, start = corruption(segments(text), vocab, forms, "verb", rng)
        damaged = text[:start] + wrong + text[start + len(original):]
        output.write(json.dumps([damaged, text]) + "\n")
        ids.add(article)
(work / "all-articles.txt").write_text("\n".join(sorted(ids)) + "\n")
print(digest(source))
