"""Keep general legal propositions. No raw court text is committed."""
from collections import Counter, defaultdict
import gzip
import hashlib
import html
import json
from pathlib import Path
import re
import sys
from urllib.parse import urlparse, parse_qs

HERE = Path(__file__).resolve().parent
CACHE = HERE.parent / ".corpus"
WORK = CACHE / "civil"
sys.path.insert(0, str(HERE.parent / "fresh"))
from prepare import digest, fingerprint

LEGAL = re.compile(r"民法|法律|立法|規定|原則|依照|依法|權利|義務|要件|責任|處分|證據|訴訟|條例|法第|法院|法規|正當程序|損害賠償|契約|民事|自由|違法|判例|給付|時效|不當得利|債權|債務|繼承|物權|所有權|請求權|舉證|賠償|推定|擔保|租賃|消滅|抵押|侵權|買賣|履行|可歸責|法定|雇主|勞工|違約|保險|因果關係|過失|無效")
EXCLUDE = re.compile(r"兩造|前揭|前開|上開|卷內|卷宗|地段|地址|電話|行號|公所|帳戶|經查|財團|建設|本案|本訴|公司|銀行|大學|醫院|學校|廠商|經理|商行|系爭|當事人姓名|參加人|檢察官|聲請人|被害人|同案|原審|原判決|本院|本件|本案|原告|被告|上訴人|證人|代理人|姓名|地址|地號|住址|路段|律師|法官|住居|先生|女士|股份|某|等人|甲|乙|丙|卷第|年度|字第|號判決|號裁定|見卷|判決如主文|書記官|新臺幣|萬元|年月日|住在|地政事務所|戶籍|區公所|號房|未成年子女|訴外人|另案|[縣市區鄉鎮村里路街巷弄]|[0-9]{4}|[0-9]+[年月日號元]")
ALLOWED = re.compile(r"[一-鿿0-9，：「」（）、]+")


def extract(page):
    # Older rulings use a preformatted text block; newer ones use nested HTML.
    body = page.split('class="col-td jud_content"', 1)[-1].split('<!--', 1)[0]
    body = body.split('class="tab_content"', 1)[-1].split('</td>', 1)[0]
    body = re.sub(r"<[^>]+>", "", body)
    body = re.sub(r"\s+", "", html.unescape(body))
    if "判決" not in body[:100] or "理由" not in body:
        return
    header, body = body.split("理由", 1)
    # Exclude possible names appearing in the case header.
    names = set(re.findall(r"(?:原告|被告|上訴人|代表人|代理人|輔佐人|參加人|律師)([一-鿿]{2})", header))
    body = body.split("據上論結", 1)[0]
    for sentence in re.split("[。；]", body):
        s = re.sub(r"^(?:[一二三四五六七八九十]+、|[㈠-㈩]|（[一二三四五六七八九十]+）|[「」：])+", "", sentence).rstrip("」")
        if not (14 <= len(s) <= 160 and LEGAL.search(s) and not EXCLUDE.search(s) and ALLOWED.fullmatch(s)):
            continue
        if s.startswith(("，","、","）")) or any(n in s for n in names):
            continue
        if s.count("「") != s.count("」") or s.count("（") != s.count("）"):
            continue
        yield s + "。"


def prior():
    with (CACHE / "legal/previous.bin").open("rb") as f:
        seen = set(iter(lambda: f.read(16), b""))
    for part in ("legal/zh", "public/combined", "recall"):
        with gzip.open(CACHE / part / "sentences.tsv.gz", "rt") as f:
            seen.update(fingerprint(row.split("\t", 2)[2]) for row in f)
    return seen


def family(jid):
    return ",".join(jid.split(",")[:4])


def main():
    seen = prior()
    previous = json.loads((HERE.parent / "public/sources.json").read_text())
    excluded = {family(parse_qs(urlparse(v["url"]).query)["id"][0])
                for v in previous.values() if v["group"] == "V"}
    sources = json.loads((HERE / "sources.json").read_text())
    counts, courts, years = Counter(), defaultdict(Counter), defaultdict(Counter)
    articles, splits = set(), {}
    target = WORK / "sentences.tsv.gz"
    with target.open("wb") as raw, gzip.GzipFile(filename="",mode="wb",fileobj=raw,mtime=0) as out:
        for key,item in sources.items():
            case = family(item["jid"])
            if case in excluded:
                continue
            split = "test" if int(hashlib.sha256(case.encode()).hexdigest(),16)%5 == 0 else "train"
            data = gzip.decompress((WORK / (key+".gz")).read_bytes())
            if hashlib.sha256(data).hexdigest() != item["sha256"]:
                raise ValueError(key)
            n = 0
            for s in extract(data.decode()):
                fp = fingerprint(s)
                if fp in seen:
                    continue
                seen.add(fp)
                out.write(f"{split}\t{key}\t{s}\n".encode())
                n += 1
            if n:
                splits[key] = dict(split=split,rows=n)
                courts[item["court"]][split] += n
                years[item["year"]][split] += n
                counts[split] += n
                if split == "train":
                    articles.add(item["url"])
    (HERE.parents[1]/"public/civil-sources.txt.gz").write_bytes(gzip.compress(
        "".join(url+"\n" for url in sorted(articles)).encode(),mtime=0))
    summary = dict(counts=counts,documents=Counter(v["split"] for v in splits.values()),
                   courts=courts,years=years,sha256=digest(target))
    for name,obj in [("report",summary),("split",splits)]:
        (HERE/(name+".json")).write_text(json.dumps(obj,indent=2)+"\n")
    print(summary)


if __name__=="__main__":
    main()
