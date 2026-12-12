"""Extract de-duplicated Taiwanese legal, examination and public sector sentences."""
import csv
from collections import Counter, defaultdict
import gzip
import html
import json
from pathlib import Path
import re
import sys
import zipfile

HERE = Path(__file__).resolve().parent
CACHE = HERE.parent / ".corpus"
WORK = CACHE / "public"
RAW = WORK / "raw"
for folder in ("fresh", "exams", "wiki", "legal"):
    sys.path.insert(0, str(HERE.parent / folder))
from prepare import digest, fingerprint, HAN
from prepare_exams import prompts
from collect import exam, clean
from corpus_parts import checksum


def court(path):
    page = path.read_text()
    block = page.split('<div class="text-pre text-pre-in">', 1)[1].split('</div>', 1)[0]
    text = re.sub(r'\s+', '', html.unescape(re.sub('<[^>]*>', '', block)))
    if "判決" not in text[:100]:
        return
    text = re.split("理由", text, maxsplit=1)[-1].split("據上論結")[0]
    # Keep general legal propositions, excluding case narratives, parties and citations.
    for s in re.split(r'[。；]', text):
        s = re.sub(r'^[一二三四五六七八九十]+、|^[㈠-㈩]', '', s)
        s = re.sub(r'^[「」：]+|[「」]+$', '', s)
        if not re.search("民法|刑法|訴訟法|憲法|行政法|法律|立法|規定|原則|權利|義務|要件|責任|處分|證據能力|訴訟程序|條例|法第|法院|法規|正當程序|損害賠償|契約自由|公共利益|言論自由|違法|判例", s):
            continue
        if re.search("公司|銀行|大學|醫院|學校|經理|區公所|系爭|被上訴|當事人|參加人|檢察官|聲請人|被害|嫌疑人|告訴|告發|同案|原審|原判決|原處分|原裁定|本院|本件|本案|原告|被告|上訴人|當事人|證人|告訴人|被害人|代理人|姓名|地址|地號|路段|律師|法官|住居|先生|女士|股份|有限公司|某|等人|甲|乙|丙|○|〇|卷第|年度|字第|[A-Za-z０-９]|[0-9]{4}", s):
            continue
        if re.fullmatch(r'[一-鿿0-9，：「」（）、]+', s):
            yield s + "。"


def sources(name, item):
    path = RAW / name
    group = item["group"]
    if group in ("A","V","M"):
        for s in court(path):
            yield name, s
    elif group == "national":
        for para in exam(path):
            for s in clean(para, False):
                yield name, s
    elif name.endswith(".pdf"):
        for s in prompts(path, "zh"):
            yield name, s
    elif group == "law":
        with zipfile.ZipFile(path) as z:
            laws = json.loads(z.read("ChLaw.json").decode("utf-8-sig"))["Laws"]
        for law in laws:
            if law["LawAbandonNote"]:
                continue
            for row in law["LawArticles"]:
                if row["ArticleType"] == "A":
                    for s in re.findall(r'[^。；\n]+[。；]',row["ArticleContent"]):
                        yield law['LawURL'], re.sub(r'\s+', '', s)
    else:
        with path.open(encoding="utf-8-sig") as f:
            rows = csv.DictReader(f) if name.startswith("g17") else json.load(f)
            if name == "g95226":
                rows = rows["item"]
            for i, row in enumerate(rows):
                text = html.unescape(re.sub("<[^>]*>", "", row[item["field"]]))
                for s in re.findall(r'[^。？！\n]+[。？！]',text):
                    if not re.search(r'聯絡|電話|傳真|地址|先生|女士|姓名|記者|署長|關長|表示|主任|洽詢|信箱|[a-zA-Z@]|[0-9]{4}',s):
                        yield f"{name}-{i}", s.strip()


def main():
    dest = WORK / "combined"
    dest.mkdir(exist_ok=True)
    manifest = HERE / "sources.json"
    registry = json.loads((manifest if manifest.exists() else RAW / "registry").read_text())
    earlier = CACHE / "legal/combined"
    prior = json.loads((HERE.parent / "legal/combined.json").read_text())
    if digest(earlier / "sentences.tsv.gz") != prior["sha256"]:
        raise ValueError("Unexpected legal corpus")
    with gzip.open(earlier / "sentences.tsv.gz", "rt") as source:
        seen = {fingerprint(line.split("\t",2)[2]) for line in source}
    if len(sys.argv) != 2:
        raise ValueError("Pass baseline workspace")
    else:
        with gzip.open(Path(sys.argv[1]) / "model/.corpus/sentences.tsv.gz","rt") as source:
            seen.update(fingerprint(line.split("\t",2)[2]) for line in source)
    rows = {}
    for name, item in registry.items():
        sha = digest(RAW / name)
        if item.get("sha256",sha) != sha:
            raise ValueError(name)
        item["sha256"] = sha
        for doc, s in sources(name,item):
            if not 9 <= len(s) <= 180 or len(HAN.findall(s)) < len(s)*0.7 or re.search(r'[\t\n�\ue000-\uf8ff]',s):
                continue
            if any(s.count(a)!=s.count(b) for a,b in ("「」","（）")):
                continue
            key = fingerprint(s)
            if key in seen:
                continue
            split = item.get("split") or ("test" if int.from_bytes(fingerprint(doc)[:2],"big") % 25 == 0 else "train")
            if key not in rows or split == "test":
                rows[key] = split,name,doc,s
    counts, by_name, groups, urls = Counter(),defaultdict(Counter),defaultdict(Counter),set()
    target = dest / "sentences.tsv.gz"
    with target.open("wb") as f, gzip.GzipFile(filename="",fileobj=f,mode="wb",mtime=0) as out:
        for split,name,doc,s in rows.values():
            item = registry[name]
            counts[split] += 1
            groups[item["group"]][split] += 1
            by_name[name][split] += 1
            out.write(f"{split}\t{doc}\t{s}\n".encode())
            if split == "train":
                urls.add(doc if name=="law" else item["url"])
    manifest.write_text(json.dumps({n:dict(item, counts=by_name[n]) for n,item in registry.items()},ensure_ascii=False,indent=2)+"\n")
    (dest/"articles.txt").write_bytes((earlier/"articles.txt").read_bytes()+"".join(u+"\n" for u in sorted(urls)).encode())
    report = dict(counts=dict(Counter(prior["counts"])+counts), added=counts, groups=groups, sha256=checksum(target))
    for p in (dest/"corpus.json",HERE/"combined.json"):
        p.write_text(json.dumps(report,indent=2)+"\n")
    print(report)

if __name__=="__main__":
    main()
