"""Prepare Taiwan open government prose, reserving entire documents for evaluation."""
import csv
from collections import Counter
import gzip
import hashlib
import html
from itertools import islice
import json
from pathlib import Path
import re
import sys
import xml.etree.ElementTree as ET

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(ROOT / "model/fresh"))
from prepare import digest, fingerprint, HAN, TOKEN, SEGMENT

CACHE = ROOT / "model/.corpus"
WORK = CACHE / "taiwan"
CONTACT = re.compile(r"聯絡人|聯絡電話|洽詢|連絡人|電子信箱|新聞聯絡|分機|電話[:：]|傳真|\d{7,}|@|網址|https?://|www\.|\b(?:tel|fax|email)\b", re.I)


def articles(key, meta):
    source = WORK / "raw" / key
    if meta.get("sha256") and digest(source) != meta["sha256"]:
        raise ValueError(f"Snapshot changed: {key}")
    field = meta["field"]
    if meta["format"] == "XML":
        for node in ET.parse(source).iterfind(".//item"):
            yield node.findtext(field, "")
    elif meta["format"] == "CSV":
        with source.open(encoding="utf-8-sig", newline="") as f:
            reader = csv.DictReader(f, strict=True)
            for row in islice(reader, meta.get("sample")):
                yield row[field]
    elif key == "178226":
        # Decode only the requested number of complete objects in the array.
        source_text = source.read_bytes().decode("utf-8-sig", errors="surrogateescape")
        offset = source_text.index("[") + 1
        for _ in range(meta["sample"]):
            offset = source_text.index("{", offset)
            row, offset = json.JSONDecoder().raw_decode(source_text, offset)
            yield row[field]
    else:
        data = json.loads(source.read_text(encoding="utf-8-sig"))
        if key == "179010":
            data = data[0]["result"]["records"]
        for row in data:
            yield row[field]


def clean(text):
    text = re.sub(r"(?i)<(?:br|/p|/li|/div|/h[1-6])\b[^>]*>", "\n", text)
    text = html.unescape(re.sub(r"<[^>]*>", "", text)).replace("’", "'")
    return re.sub(r"[ \t\u3000\xa0]+", " ", text).strip()


def prepare(language, registry, baseline):
    directory = "english" if language == "en" else ""
    dest = WORK / language
    dest.mkdir(exist_ok=True)
    seen = set()
    paths = [baseline / "model/.corpus" / directory, CACHE / "expanded" / directory]
    if language == "en":
        paths.append(CACHE / "english")
        for line in (CACHE / "expanded/english/confidence.jsonl").open():
            seen.add(fingerprint(json.loads(line)[1]))
    for path in paths:
        with gzip.open(path / "sentences.tsv.gz", "rt") as f:
            seen.update(fingerprint(line.split("\t", 2)[2]) for line in f)
    vocab = json.loads((WORK / "inputs.json").read_text())
    verbs = {word for group in vocab["verbs"] for word in group}
    spell = {word for word in vocab["vocabulary"] if 6 <= len(word) <= 18}
    report = {}
    ids = set()
    with (dest / "tmp.gz").open("wb") as raw, gzip.GzipFile(
            fileobj=raw, filename="", mode="wb", compresslevel=3, mtime=0) as output:
        for key, meta in registry.items():
            if meta["language"] != language:
                continue
            counts = Counter()
            checksum = hashlib.sha256()
            if meta["license"] not in {"政府資料開放授權條款-第1版", "公眾領域貢獻宣告(CC0)"}:
                raise ValueError(f"Review source terms for {key}")
            for body in articles(key, meta):
                checksum.update(json.dumps(body, ensure_ascii=False).encode() + b"\n")
                text = clean(body or "")
                if not text:
                    continue
                group = fingerprint(text)
                bucket = int.from_bytes(group[:4], "big") % 100
                split = "test" if bucket < 10 else "dev" if bucket < 20 else "train"
                article = f"data.gov.tw:{key}:{group.hex()}"
                for part in SEGMENT[language].split(text):
                    sentence = " ".join(part.split())
                    if not 12 <= len(sentence) <= 260 or CONTACT.search(sentence):
                        continue
                    if language == "zh":
                        han = len(HAN.findall(sentence))
                        if not 12 <= han <= 150 or han < len(sentence) * .55:
                            continue
                    else:
                        words = TOKEN.findall(sentence.lower())
                        if not 7 <= len(words) <= 42 or not spell.intersection(words) or not verbs.intersection(words):
                            continue
                    fp = fingerprint(sentence)
                    if fp in seen:
                        continue
                    seen.add(fp)
                    counts[split] += 1
                    if split == "train":
                        ids.add(article)
                    output.write(f"{split}\t{article}\t{sentence}\n".encode())
            if meta.get("bodySha256") and meta["bodySha256"] != checksum.hexdigest():
                raise ValueError(f"Sample changed: {key}")
            report[key] = dict(counts=counts, bodySha256=checksum.hexdigest())
    (dest / "tmp.gz").replace(dest / "sentences.tsv.gz")
    (dest / "articles.txt").write_text("\n".join(sorted(ids))+"\n")
    totals = sum((row["counts"] for row in report.values()), Counter())
    summary = dict(counts=totals, trainingDocuments=len(ids), byDataset=report, sha256=digest(dest / "sentences.tsv.gz"))
    (HERE / f"{language}.json").write_text(json.dumps(summary, indent=2)+"\n")
    print(language, totals, len(ids))


if __name__ == "__main__":
    csv.field_size_limit(5000000)
    prepare(sys.argv[1], json.loads((HERE / "sources.json").read_text()), Path(sys.argv[2]))
