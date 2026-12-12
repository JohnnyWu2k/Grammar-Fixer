"""Extract numbered prompts and clean open educational prose. Keep year 115 out of training."""
import bz2
from collections import Counter, defaultdict
import gzip
import html
import json
from pathlib import Path
import re
import subprocess
import sys
import unicodedata
import xml.etree.ElementTree as ET

from opencc import OpenCC

HERE = Path(__file__).resolve().parent
CACHE = HERE.parent / ".corpus"
WORK = CACHE / "exams"
RAW = WORK / "raw"
sys.path.insert(0, str(HERE.parent / "fresh"))
from prepare import digest, fingerprint, HAN, TOKEN

SOURCES = json.loads((HERE / "sources.json").read_text())


def prompts(path, lang):
    text = subprocess.check_output(["pdftotext", "-layout", str(path), "-"]).decode()
    text = unicodedata.normalize("NFKC", text).replace("\b", "")
    for block in re.split(r"(?m)^ *\d{1,2}\. *", text)[1:]:
        # A stem must precede an actual option. Stop at the first question mark/colon.
        parts = re.split(r"\( *A *\)", block, maxsplit=1)
        if len(parts) != 2 or "\f" in parts[0] or re.search(r"\( *[BCD] *\)", parts[0]):
            continue
        if lang == "zh":
            stem = re.sub(r"\s+", "", parts[0])
            stem = re.split(r"[?:]", stem, 1)
            if len(stem) != 2:
                continue
            # Keep only the actual question, dropping preceding passages and quotations.
            question = re.split(r"[。!」』](?!(?:的|中|一|與|字|所|為|和|之))", stem[0])[-1]
            if (re.search(r"[「」『』《》□＿_�\uE000-\uF8FF]", question)
                    or not re.search("何|哪|下列|是否|為什麼|怎樣|幾|如何|多少", question)
                    or question.startswith(("、", ",", "的", "中", "與", "和", "之"))):
                continue
            yield question.replace(",", "，").replace(";", "；") + ("？" if "?" in parts[0].split(":")[0] else "：")
        else:
            stem = " ".join(parts[0].split()).replace("’", "'")
            match = re.match(r"(?:What|Which|How|Why|When|Where|Whose|Who|Does|Is|Are|Can|According to)\b[^?!.]{8,170}\?", stem)
            if match and not re.search(r'[_“”"□�]', match[0]):
                yield match[0]


def books(path):
    convert = OpenCC("s2twp").convert
    for _, page in ET.iterparse(bz2.open(path)):
        if not page.tag.endswith("}page"):
            continue
        if page.findtext("{*}ns") == "0":
            url = "https://zh.wikibooks.org/w/index.php?oldid=" + page.findtext("{*}revision/{*}id")
            body = page.findtext("{*}revision/{*}text") or ""
            body = re.sub(r"<!--.*?-->|<ref\b[^>]*>.*?</ref>|\{\|.*?\|\}", "", body, flags=re.S | re.I)
            for line in body.splitlines():
                if not line or line[0] in "*:#;|=<!{ ":
                    continue
                line = re.sub(r"\[\[(?:[^][|:]+\|)?([^][|:]+)\]\]", r"\1", html.unescape(line))
                for s in re.findall(r"[^。？！]+[。？！]", line.replace("'''", "").replace("''", "")):
                    s = s.strip().replace("\t", " ")
                    if (12 <= len(s) <= 125 and len(HAN.findall(s)) >= len(s)*0.72
                            and not re.search(r'[<>{}\[\]|\\@=/�「」“”]|https?', s)):
                        yield url, convert(s)

        page.clear()


def novels(path):
    text = path.read_text().replace("’", "'")
    text = re.split(r"\*\*\* START OF .*?\*\*\*", text, maxsplit=1)[1]
    text = re.split(r"\*\*\* END OF .*?\*\*\*", text, maxsplit=1)[0]
    for para in re.split(r"\n\s*\n", text):
        para = " ".join(para.split())
        for s in re.split(r"(?<=[.?!])\s+", para.replace("“", "").replace("”", "")):
            if re.fullmatch(r"[A-Z][a-zA-Z ,;:'-]{18,195}[.?!]", s) and not s.isupper():
                yield SOURCES[path.name]["url"], s


def candidates(lang):
    for name, item in SOURCES.items():
        path = RAW / name
        if digest(path) != item["sha256"]:
            raise ValueError(f"Unexpected source {name}")
        if name.endswith(".pdf") and name.endswith("en.pdf") == (lang == "en"):
            split = "test" if "115" in name else "train"
            for s in prompts(path, lang):
                yield split, name, name, s
        if lang == "zh" and name == "books.bz2":
            for url, s in books(path):
                yield "train", name, url, s
        if lang == "en" and name.startswith("pg"):
            for url, s in novels(path):
                yield "train", name, url, s


def main(lang, baseline):
    dest = WORK / lang
    dest.mkdir(exist_ok=True)
    # Give held-out prompts priority if repeated verbatim across years.
    rows = {}
    for split, name, url, s in candidates(lang):
        if lang == "zh":
            if not (8 <= len(s) <= 125 and len(HAN.findall(s)) >= len(s)*0.7):
                continue
        elif len(TOKEN.findall(s.lower())) < 5:
            continue
        key = fingerprint(s)
        if split == "test" or key not in rows:
            rows[key] = split, name, url, s
    print("Candidates", len(rows), flush=True)
    directory = "english" if lang == "en" else ""
    previous = [baseline / "model/.corpus" / directory, CACHE / "taiwan/combined"]
    if lang == "en":
        previous[1:] = [CACHE / "english", CACHE / "expanded/english", CACHE / "taiwan/en"]
        for line in (CACHE / "expanded/english/confidence.jsonl").open():
            rows.pop(fingerprint(json.loads(line)[1]), None)
    for folder in previous:
        with gzip.open(folder / "sentences.tsv.gz", "rt") as source:
            for line in source:
                rows.pop(fingerprint(line.split("\t", 2)[2]), None)
    totals, by_source, articles = Counter(), defaultdict(Counter), set()
    filename = dest / "sentences.tsv.gz"
    with filename.open("wb") as f, gzip.GzipFile(filename="", fileobj=f, mode="wb", mtime=0) as out:
        for split, name, url, s in rows.values():
            if split == "train":
                articles.add(SOURCES[name]["url"] if name.endswith(".pdf") else url)
            out.write(f"{split}\t{url}\t{s}\n".encode())
            totals[split] += 1
            by_source[name][split] += 1
    (dest / "articles.txt").write_text("".join(url + "\n" for url in sorted(articles)))
    report = dict(counts=totals, bySource=by_source, sha256=digest(filename))
    (HERE / (lang + ".json")).write_text(json.dumps(report, indent=2) + "\n")
    print(totals)


if __name__ == "__main__":
    main(sys.argv[1], Path(sys.argv[2]))
