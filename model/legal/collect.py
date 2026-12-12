"""Extract legal reasoning and exam prompts from verified public documents."""
from collections import Counter, defaultdict
import gzip
import html
import json
from pathlib import Path
import re
import sys
import subprocess

HERE = Path(__file__).resolve().parent
WORK = HERE.parent / ".corpus/legal"
RAW = WORK / "raw"
sys.path.insert(0, str(HERE.parent / "fresh"))
from prepare import fingerprint, digest, HAN


def judgment(path):
    page = path.read_text()
    for section in ("主文", "理由"):
        text = page.split(f'<li class="text" title="{section}">', 1)
        if len(text) != 2:
            continue
        active = section == "主文"
        for part in re.findall(r"<pre[^>]*>(.*?)</pre>", text[1].split('<li class="title"', 1)[0], re.S):
            part = html.unescape(re.sub("<[^>]*>", "", part))
            part = re.sub(r"\s+|【\d+】", "", part)
            if re.match(r"[壹貳參肆伍陸柒捌]、", part):
                active = bool(re.search("法律上意見|判斷|審查基準|違憲審查|本庭之見解", part))
            if active:
                yield part


def exam(path):
    text = subprocess.check_output(["pdftotext", "-layout", str(path), "-"]).decode()
    for page in text.split("\f"):
        parts = re.split(r"(?m)^\s*[一二三四五六七八九十]+、", page)
        for part in parts[1:]:
            part = re.sub(r"\s+|（[每共計各第題小一二三四五六七八九十\d、，]+分）", "", part)
            yield re.split(r"（請翻頁|請接背面|代號：|頁次：", part)[0]


def clean(text, is_judgment):
    for sentence in re.findall(r"[^。？！；]+[。？！；]", text):
        if not 14 <= len(sentence) <= 200 or len(HAN.findall(sentence)) < len(sentence)*0.66:
            continue
        if re.search(r"[\ue000-\uf8ff�○〇Ｘ×＠@□]|[A-Za-z]|\d{5}|某[甲乙丙丁]|座號|作答|試卷|請翻|翻頁|（\d+分|【|】", sentence):
            continue
        if is_judgment:
            if re.search("聲請人|當事人|原告|被告|代理人|上訴人|受刑人|受害人|大法官|法官姓名|住址|姓名|先生|女士|律師|下稱|地址|案號|訴訟關係人", sentence):
                continue
            if not re.search("法|憲|規定|權|保障|原則|義務|自由|立法|審查|程序|正當|制度|國家|公共|利益|限制|平等|機關|裁判", sentence):
                continue
        if any(sentence.count(a) != sentence.count(b) for a,b in ["「」", "（）", "『』"]):
            continue
        yield sentence


def main():
    manifest = HERE / "sources.json"
    sources = json.loads((manifest if manifest.exists() else RAW / "urls.json").read_text())
    dest = WORK / "zh"
    dest.mkdir(exist_ok=True)
    with (WORK / "previous.bin").open("rb") as f:
        seen = set(iter(lambda: f.read(16), b""))
    totals, groups, used, articles = Counter(), defaultdict(Counter), {}, set()
    target = dest / "sentences.tsv.gz"
    with target.open("wb") as f, gzip.GzipFile(filename="", mode="wb", fileobj=f, mtime=0) as output:
        for name, meta in sorted(sources.items(), key=lambda x: -x[1]["year"]):
            path = RAW / name
            if not path.exists() and not manifest.exists():
                continue
            sha = digest(path)
            if meta.get("sha256", sha) != sha:
                raise ValueError(name)
            is_judgment = name.startswith("j")
            split = "test" if meta["year"] == 115 else "train"
            count = 0
            for para in (judgment if is_judgment else exam)(path):
                for sentence in clean(para, is_judgment):
                    fp = fingerprint(sentence)
                    if fp in seen:
                        continue
                    seen.add(fp)
                    output.write(f"{split}\t{name}\t{sentence}\n".encode())
                    totals[split] += 1
                    groups[name[0]][split] += 1
                    count += 1
            if count:
                used[name] = dict(meta, sha256=sha, rows=count, split=split)
                if split == "train":
                    articles.add(meta["url"])
    if not all(groups[k][s] for k in "ej" for s in ("test", "train")):
        raise ValueError(groups)
    (dest / "articles.txt").write_text("".join(url + "\n" for url in sorted(articles)))
    manifest.write_text(json.dumps(used, ensure_ascii=False, indent=2) + "\n")
    report = dict(counts=totals, groups=groups, sha256=digest(target))
    (HERE / "zh.json").write_text(json.dumps(report, indent=2) + "\n")
    print(report)


if __name__ == "__main__":
    main()
