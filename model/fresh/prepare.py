"""Prepare the experiment from local source archives and the verified baseline corpus."""
import argparse
import bz2
from collections import Counter
import gzip
import hashlib
import json
from pathlib import Path
import re
import tarfile
import unicodedata
import xml.etree.ElementTree as ET
from zipfile import ZipFile

from opencc import OpenCC
from pyarrow.parquet import ParquetFile

ROOT = Path(__file__).resolve().parents[2]
TOKEN = re.compile(r"[a-z]+(?:'[a-z]+)*")
HAN = re.compile("[一-鿿]")
OLD_AGREEMENT = re.compile(r"^(Every Monday|On most mornings|Before the doors open|During the afternoon shift|At the start of each week|After the morning meeting|Before lunch|At closing time|On busy days|Every other Friday), ", re.I)
SEGMENT = {"en": re.compile(r"(?<=[.!?])\s+|\n+"), "zh": re.compile(r"(?<=[。？！])|\n+")}


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def fingerprint(sentence):
    text = "".join(c for c in unicodedata.normalize("NFKC", sentence).casefold() if c.isalnum())
    return hashlib.blake2b(text.encode(), digest_size=16).digest()


def sources(raw, lang):
    code = "eng" if lang == "en" else "cmn"
    with bz2.open(raw / f"{code}.tsv.bz2", "rt") as f:
        for row in f:
            sid, _, sentence, author, *_ = row.rstrip("\n").split("\t")
            if author != r"\N":
                yield "tatoeba", author, f"{sid}:{author}", sentence
    with ZipFile(raw / "gv.zip") as archive:
        align = ET.fromstring(archive.read("GlobalVoices.en-zht.xml"))
        name = "en" if lang == "en" else "zht"
        with archive.open("GlobalVoices.en-zht." + name) as stream:
            for group in align.iter("linkGrp"):
                doc = group.attrib["fromDoc"]
                for link in group.findall("link"):
                    yield "globalvoices", doc, doc, next(stream).decode()
                if next(stream).strip():
                    raise ValueError("Misaligned Global Voices document boundary")
            if stream.read():
                raise ValueError("Trailing Global Voices lines")
    mdn = "en" if lang == "en" else "intl"
    locale = "en-us" if lang == "en" else "zh-tw"
    with tarfile.open(raw / f"mdn-{mdn}.tgz", "r|gz") as tar:
        for member in tar:
            if f"/files/{locale}/" not in member.name or not member.name.endswith("/index.md"):
                continue
            page = member.name.split("/files/", 1)[1]
            body = tar.extractfile(member).read().decode().split("---", 2)[-1]
            body = re.sub(r"```.*?```", "", body, flags=re.S)
            for line in body.splitlines():
                if not line or line[0] in "<#*-| >" or any(c in line for c in "{}[]`"):
                    continue
                for sentence in SEGMENT[lang].split(line):
                    yield "mdn", page, page, sentence
    for path in sorted(raw.glob(f"wiki-{lang}*.parquet")):
        for batch in ParquetFile(path).iter_batches(batch_size=64, columns=["id","text"]):
            for row in batch.to_pylist():
                for sentence in SEGMENT[lang].split(row["text"])[:100]:
                    yield "wikipedia", str(row["id"]), str(row["id"]), sentence


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("language", choices=["en","zh"])
    parser.add_argument("raw", type=Path)
    parser.add_argument("baseline", type=Path)
    args = parser.parse_args()
    raw, lang = args.raw, args.language
    checksums = Path(__file__).with_name("sources.sha256")
    for row in checksums.read_text().splitlines():
        expected_hash, name = row.split()
        if digest(raw / name) != expected_hash:
            raise ValueError(f"Unexpected source archive: {name}")
    track = "english" if lang == "en" else "wiki"
    subdir = "english" if lang == "en" else ""
    dest = ROOT / "model/.corpus" / subdir
    dest.mkdir(parents=True, exist_ok=True)
    old = args.baseline / "model/.corpus" / subdir / "sentences.tsv.gz"
    expected = json.loads((args.baseline / f"model/{track}/corpus-report.json").read_text())
    if digest(old) != expected["sha256"]:
        raise ValueError("Baseline corpus hash mismatch")
    with gzip.open(old, "rt") as f:
        seen = {fingerprint(row.split("\t",2)[2]) for row in f}
    for file in [ROOT/"model/english/handwritten.jsonl", ROOT/"model/holdout.tsv", ROOT/"model/zhuyin/handwritten.tsv"]:
        for row in file.read_text().splitlines():
            for field in (json.loads(row) if file.suffix==".jsonl" else row.split("\t")):
                if isinstance(field,str):
                    seen.add(fingerprint(field))
    vocab = json.loads((raw/"inputs.json").read_text())
    spell = {w for w in vocab["vocabulary"] if 6 <= len(w) <= 18}
    verbs = {w for family in vocab["verbs"] for w in family}
    converter = OpenCC("s2twp")
    limits = {"train": 3_500_000 if lang == "en" else 500_000, "dev": 10_000, "test": 10_000}
    counts = Counter()
    breakdown = Counter()
    attributions = set()
    corpus = dest / "sentences.tsv.gz"
    temporary = dest / "sentences.tmp.gz"
    with temporary.open("wb") as file, gzip.GzipFile(
        filename="", fileobj=file, mode="wb", mtime=0, compresslevel=2
    ) as out:
        for provider, group, source, text in sources(raw, lang):
            text = " ".join(text.split()).replace("’", "'")
            if not 5 <= len(text) <= 260 or "://" in text:
                continue
            if lang == "en":
                tokens = TOKEN.findall(text.lower())
                eligible = (4 <= len(tokens) <= 42 and verbs.intersection(tokens)
                            and spell.intersection(tokens) and not OLD_AGREEMENT.match(text))
                if not eligible:
                    continue
            else:
                if not 5 <= len(HAN.findall(text)) <= 120:
                    continue
                text = converter.convert(text)

            group_hash = hashlib.sha256((provider + ":" + group).encode()).digest()
            bucket = int.from_bytes(group_hash[:4], "big") % 100
            split = "test" if bucket < 8 else "dev" if bucket < 16 else "train"
            # Reserve held-out space for sources visited later in the stream.
            if split != "train" and provider != "wikipedia" and breakdown[provider, split] >= 1200:
                continue
            if counts[split] >= limits[split]:
                continue
            key = fingerprint(text)
            if key in seen:
                continue
            seen.add(key)
            out.write(f"{split}\t{provider}:{source}\t{text}\n".encode())
            counts[split] += 1
            breakdown[provider, split] += 1
            if split == "train":
                attributions.add(provider + ":" + source)
            if counts == limits:
                break
    if counts != limits:
        raise ValueError(f"Insufficient accepted rows: {counts}")
    temporary.replace(corpus)
    (dest / "articles.txt").write_text("\n".join(sorted(attributions)) + "\n")
    providers = sorted({provider for provider, split in breakdown})
    result = {
        "counts": counts,
        "by_source": {p: {s: breakdown[p, s] for s in limits} for p in providers},
        "sha256": digest(corpus),
        "baseline_excluded": expected["sha256"],
    }
    for path in [dest / "corpus.json", ROOT / f"model/{track}/corpus-report.json"]:
        path.write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps(result), flush=True)


if __name__ == "__main__":
    main()
