"""Build an independent training set, keeping whole revisions for validation."""
from collections import Counter
import bz2
import gzip
import html
import json
from pathlib import Path
import re
import sys
import xml.etree.ElementTree as ET
from opencc import OpenCC

HERE = Path(__file__).resolve().parent
CACHE = HERE.parent / ".corpus"
WORK = CACHE / "recall"
sys.path.insert(0, str(HERE.parent / "fresh"))
from prepare import digest, fingerprint, HAN

archive = WORK / "news.bz2"
assert digest(archive) == "70ce7a0b130f78fa81ce996c7189b6a3a923d4c7977a2cee24e565239468ba59"
with (CACHE / "legal/previous.bin").open("rb") as f:
    seen = set(iter(lambda: f.read(16), b""))
for part in ["legal/zh", "public/combined"]:
    with gzip.open(CACHE / part / "sentences.tsv.gz", "rt") as f:
        seen.update(fingerprint(row.split("\t", 2)[2]) for row in f)
convert = OpenCC("s2twp").convert
counts, ids = Counter(), set()
target = WORK / "sentences.tsv.gz"
with target.open("wb") as raw, gzip.GzipFile(filename="", mode="wb", fileobj=raw, mtime=0) as out:
    for _, page in ET.iterparse(bz2.open(archive)):
        if not page.tag.endswith("}page"):
            continue
        if page.findtext("{*}ns") != "0":
            page.clear()
            continue
        rev = page.findtext("{*}revision/{*}id")
        text = page.findtext("{*}revision/{*}text") or ""
        page.clear()
        split = "dev" if int(rev) % 10 == 0 else "train"
        text = re.sub(r"<!--.*?-->|<ref\b[^>]*>.*?</ref>|\{\{[^{}]*\}\}", "", text, flags=re.S|re.I)
        text = re.sub(r"\[\[(?:[^][|]+\|)?([^][|:]+)\]\]", r"\1", html.unescape(text))
        used = 0
        for s in re.findall(r"[^。？！\n]+[。？！]", text):
            s = s.replace("'''","").replace("''","").strip()
            if not 14 <= len(s) <= 85 or len(HAN.findall(s)) < len(s)*0.78:
                continue
            if re.search(r"[\[\]{}<>|=/*@#\t�]|維基新聞|维基新闻|https?", s):
                continue
            s = convert(s)
            key = fingerprint(s)
            if key in seen:
                continue
            seen.add(key)
            ids.add(rev)
            counts[split] += 1
            out.write(f"{split}\t{rev}\t{s}\n".encode())
            used += 1
            if used == 6:
                break
(HERE.parents[1] / "public/wikinews-revisions.txt.gz").write_bytes(gzip.compress(
    "".join(f"https://zh.wikinews.org/w/index.php?oldid={r}\n" for r in sorted(ids)).encode(),mtime=0))
report = dict(archive=digest(archive), sha256=digest(target), articles=len(ids), counts=counts)
(HERE / "news.json").write_text(json.dumps(report,indent=2)+"\n")
print(report)
