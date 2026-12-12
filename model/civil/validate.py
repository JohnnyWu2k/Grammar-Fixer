"""Audit exact split isolation, training attribution and accompanying reports."""
from collections import Counter
import json
from prepare_civil import HERE, WORK, digest, family, fingerprint, gzip, prior


def read(name):
    return json.loads((HERE / name).read_text())


def main():
    sources, split, report = map(read, ["sources.json", "split.json", "report.json"])
    target = WORK / "sentences.tsv.gz"
    assert digest(target) == report["sha256"]
    used, counts, documents = {}, Counter(), Counter()
    seen = prior()
    urls = set()
    with gzip.open(target,"rt") as source:
        for row in source:
            partition,key,s = row.rstrip("\n").split("\t")
            item = sources[key]
            case = family(item["jid"])
            assert item["jid"].startswith(item["court"]+"V,")
            assert used.setdefault(case,partition) == partition == split[key]["split"]
            fp = fingerprint(s)
            assert fp not in seen
            seen.add(fp)
            counts[partition] += 1
            documents[key] += 1
            if partition == "train":
                urls.add(item["url"])
    assert counts == report["counts"]
    assert documents == {k:v["rows"] for k,v in split.items()}
    with gzip.open(HERE.parents[1] / "public/civil-sources.txt.gz", "rt") as source:
        assert urls == set(source.read().splitlines())
    print("Validated:",len(documents),"judgments,",len(used),"case numbers,",counts)


if __name__ == "__main__":
    main()
