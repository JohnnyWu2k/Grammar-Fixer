"""Extend the four-million-sentence training run without changing holdouts."""
import argparse
import gzip
import hashlib
import json
from pathlib import Path
import sys

from opencc import OpenCC
from pyarrow.parquet import ParquetFile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "model/fresh"))
from prepare import digest, fingerprint, TOKEN, OLD_AGREEMENT, HAN, SEGMENT


def generate(raw, lang, known, target):
    vocab = json.loads((raw / "inputs.json").read_text())
    verbs = {v for forms in vocab["verbs"] for v in forms}
    spell = {w for w in vocab["vocabulary"] if 6 <= len(w) <= 18}
    converter = OpenCC("s2twp")
    # Read shard zero first and cap the contribution from each article.
    count = 0
    file = raw / f"wiki-{lang}.parquet"
    checksums = (ROOT / "model/fresh/sources.sha256").read_text().splitlines()
    expected = {name: sha for sha, name in (row.split() for row in checksums)}
    if digest(file) != expected[file.name]:
        raise ValueError(f"Unexpected snapshot: {file.name}")
    print(file.name, count, flush=True)
    for batch in ParquetFile(file).iter_batches(batch_size=128, columns=["id", "text"]):
        for article in batch.to_pylist():
            group = f"wikipedia:{article['id']}"
            if int.from_bytes(hashlib.sha256(group.encode()).digest()[:4], "big") % 100 < 16:
                continue
            accepted = 0
            for fragment in SEGMENT[lang].split(article["text"]):
                text = " ".join(fragment.split()).replace("’", "'")
                if not 12 <= len(text) <= 260 or "://" in text:
                    continue
                if lang == "en":
                    tokens = TOKEN.findall(text.lower())
                    if not 7 <= len(tokens) <= 40 or OLD_AGREEMENT.match(text):
                        continue
                    if not verbs.intersection(tokens) or not spell.intersection(tokens):
                        continue
                else:
                    if not 12 <= len(HAN.findall(text)) <= 100:
                        continue
                    text = converter.convert(text)
                key = fingerprint(text)
                if key in known:
                    continue
                known.add(key)
                yield group, text
                count += 1
                accepted += 1
                if count == target:
                    return
                if accepted == 30:
                    break
    raise ValueError(f"Only {count} new training sentences")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("lang", choices=["zh", "en"])
    parser.add_argument("raw", type=Path)
    parser.add_argument("baseline", type=Path)
    args = parser.parse_args()
    lang = args.lang
    subdir = "english" if lang == "en" else ""
    track = subdir or "wiki"
    target = 1_500_000 if subdir else 2_000_000
    base = ROOT / "model/.corpus" / subdir
    dest = ROOT / "model/.corpus/expanded" / subdir
    dest.mkdir(exist_ok=True, parents=True)
    seen = set()
    for root in (args.baseline, ROOT):
        corpus = root / "model/.corpus" / subdir / "sentences.tsv.gz"
        report = json.loads((root / f"model/{track}/corpus-report.json").read_text())
        if digest(corpus) != report["sha256"]:
            raise ValueError("Unexpected input corpus")
        with gzip.open(corpus, "rt") as source:
            seen.update(fingerprint(row.split("\t", 2)[2]) for row in source)
    for line in (ROOT / "model/english/handwritten.jsonl").read_text().splitlines():
        seen.update(fingerprint(field) for field in json.loads(line)[1:])
    for line in (ROOT / "model/holdout.tsv").read_text().splitlines():
        seen.update(fingerprint(field) for field in line.split("\t"))

    ids = set()
    temporary = dest / "sentences.partial"
    with temporary.open("wb") as f, gzip.GzipFile(fileobj=f, filename="", mode="wb", mtime=0, compresslevel=2) as out:
        if lang == "zh":
            with gzip.open(base / "sentences.tsv.gz", "rb") as source:
                for line in source:
                    out.write(line)
        for group, text in generate(args.raw, lang, seen, target):
            ids.add(group)
            out.write(f"train\t{group}\t{text}\n".encode())
    temporary.replace(dest / "sentences.tsv.gz")
    ids.update((base / "articles.txt").read_text().splitlines())
    (dest / "articles.txt").write_text("\n".join(sorted(ids)) + "\n")
    counts = {"train": target} if subdir else dict(report["counts"], train=report["counts"]["train"] + target)
    result = dict(counts=counts, added=target, previous=report["sha256"],
                  sha256=digest(dest / "sentences.tsv.gz"))
    for path in (dest / "corpus.json", ROOT / f"model/expanded/{lang}-corpus.json"):
        path.write_text(json.dumps(result, indent=2) + "\n")
    print(result)


if __name__ == "__main__":
    main()
