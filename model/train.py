"""Fit a masked-context multinomial naive Bayes classifier (Python standard library)."""
from collections import Counter
import json
import math
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parents[1]
counts = {label: Counter() for label in '在再'}
for row in (ROOT / 'model/train.txt').read_text().splitlines():
    left, label, right = re.fullmatch(r'(.*)\[([在再])\](.*)', row).groups()
    for side, fragment in [('L', left[-2:]), ('R', right[:2])]:
        if len(fragment) == 2:
            counts[label][side + fragment] += 1

# Equal class priors. Both classes have two context observations per full window.
# Positive weights favor 再. Unseen features contribute zero at inference time.
vocab = sorted(counts['再'].keys() | counts['在'].keys())
weights = {}
for key in vocab:
    def likelihood(label):
        return (counts[label][key] + 0.25) / (counts[label].total() + len(vocab) * 0.25)
    weights[key] = round(math.log(likelihood('再') / likelihood('在')), 4)
(ROOT / 'src/data/homophone.json').write_text(
    json.dumps(weights, ensure_ascii=False, separators=(',', ':')) + '\n')
