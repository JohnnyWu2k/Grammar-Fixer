"""Freeze one English corruption per eligible 115 prompt with a fixed seed."""
import json
from pathlib import Path
import random
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "english"))
from training_data import corpus, corruption, inputs, segments

directory = HERE.parent / ".corpus/exams/en"
vocab, forms = inputs()
rng = random.Random(74132)
with (directory / "cases-test.jsonl").open("w") as out:
    for split, article, sentence in corpus(directory):
        if split != "test":
            continue
        tokens = segments(sentence)
        kind = "verb" if any(t[1] in forms for chunk in tokens for t in chunk) else "spelling"
        if kind == "spelling" and not any(6 <= len(t[0]) <= 18 and t[0].isalpha() and t[1] in vocab
                                          for chunk in tokens for t in chunk):
            continue
        _, _, correct, wrong, start = corruption(tokens, vocab, forms, kind, rng)
        error = sentence[:start] + wrong + sentence[start + len(correct):]
        out.write(json.dumps([kind, error, sentence, article]) + "\n")
