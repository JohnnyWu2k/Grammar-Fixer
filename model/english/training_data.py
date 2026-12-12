"""Shared tokenization and deterministic spell/verb corruptions."""
import gzip
import json
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[2]
WORK = ROOT / "model/.corpus/english"
TOKEN = re.compile(r"[A-Za-z]+(?:'[A-Za-z]+)*")
CHUNKS = re.compile(r"[A-Za-z']+(?:[ \t]+[A-Za-z']+)*")


def corpus(directory=WORK):
    with gzip.open(directory / "sentences.tsv.gz", "rt") as source:
        for line in source:
            split, article, sentence = line.rstrip("\n").split("\t", 2)
            yield split, article, sentence


def inputs():
    data = json.loads(subprocess.check_output(["bun", "model/english/inputs.ts"], cwd=ROOT))
    vocabulary = {word: i + 1 for i, word in enumerate(data["vocabulary"])}
    forms = {}
    for family in data["verbs"]:
        for word in family:
            forms.setdefault(word, set()).update(family)
    return vocabulary, {word: sorted(others - {word}) for word, others in forms.items()}


def typo(word, known, rng):
    for _ in range(8):
        index = rng.randrange(1, len(word) - 1)
        mode = rng.randrange(4)
        if mode == 0:
            wrong = word[:index] + word[index + 1] + word[index] + word[index + 2:]
        elif mode == 1:
            wrong = word[:index] + word[index + 1:]
        elif mode == 2:
            wrong = word[:index] + word[index] + word[index:]
        else:
            wrong = word[:index] + rng.choice("aeiounstr") + word[index + 1:]
        if wrong != word and wrong not in known:
            return wrong
    return word[:2] + "xqx" + word[2:]


def corruption(segments, vocabulary, forms, category, rng):
    if category == "spelling":
        # Match the browser's policy of leaving capitalized names alone.
        which = [(tokens, i) for tokens in segments for i, token in enumerate(tokens)
                 if 6 <= len(token[0]) <= 18 and token[0].isalpha() and token[0].islower() and token[1] in vocabulary]
        if not which:
            which = [(tokens, i) for tokens in segments for i, token in enumerate(tokens)
                     if 6 <= len(token[0]) <= 18 and token[0].isalpha() and token[1] in vocabulary]
    else:
        which = [(tokens, i) for tokens in segments for i, token in enumerate(tokens) if token[1] in forms]
    tokens, index = rng.choice(which)
    raw, correct, start = tokens[index]
    wrong = typo(correct, vocabulary, rng) if category == "spelling" else rng.choice(forms[correct])
    return tokens, index, raw, wrong.capitalize() if raw[0].isupper() else wrong, start


def segments(sentence):
    return [[(token[0], token[0].lower(), part.start() + token.start())
             for token in TOKEN.finditer(part[0])] for part in CHUNKS.finditer(sentence)]
