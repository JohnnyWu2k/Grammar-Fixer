"""Generate disjoint English Wikipedia evaluation cases."""
import argparse
from collections import Counter
import hashlib
import json
import random

from training_data import WORK, corpus, corruption, inputs, segments


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("split", choices=["dev", "test"])
    parser.add_argument("--taiwan", action="store_true")
    args = parser.parse_args()
    directory = WORK.parent / "taiwan/en" if args.taiwan else WORK
    vocab, forms = inputs()
    rng = random.Random(74132)
    counts = Counter()
    filename = directory / f"cases-{args.split}.jsonl"
    with filename.open("w") as out:
        for split, article, sentence in corpus(directory):
            if split != args.split:
                continue
            category = "spelling" if counts["spelling"] == counts["verb"] else "verb"
            _, _, correct, wrong, start = corruption(segments(sentence), vocab, forms, category, rng)
            sentence_with_error = sentence[:start] + wrong + sentence[start + len(correct):]
            out.write(json.dumps([category, sentence_with_error, sentence, article]) + "\n")
            counts[category] += 1
    print(json.dumps({"split": args.split, "cases": dict(counts),
                      "sha256": hashlib.sha256(filename.read_bytes()).hexdigest()}, indent=2))


if __name__ == "__main__":
    main()
