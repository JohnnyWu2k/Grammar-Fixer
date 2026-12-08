"""Pairwise logistic regression over local character n-grams, quantized for the Worker."""
import base64
from collections import Counter, defaultdict
import json
import math
from pathlib import Path
import random
import subprocess
import zlib

ROOT = Path(__file__).resolve().parents[1]
rows = [json.loads(line) for line in subprocess.check_output(
    ["bun", "model/corpus.ts"], cwd=ROOT, text=True).splitlines()]
rng = random.Random(9241)
size = 65536
weights = [0.] * size
anchors = defaultdict(lambda: defaultdict(set))
groups = Counter()
pairs = []

def han(c):
    return len(c) == 1 and '一' <= c <= '鿿'

def features(left, token, right):
    # The same hashed UTF-8 features run in TypeScript. No source sentence is stored.
    keys = [token, left[-1:]+'|'+token, token+'|'+right[:1],
            left[-2:]+'|'+token, token+'|'+right[:2], left[-1:]+'|'+token+'|'+right[:1]]
    return [zlib.crc32(k.encode()) % size for k in keys]

def add(left, bad, good, right):
    pairs.append((features(left, bad, right), features(left, good, right)))

readings = defaultdict(set)
known = set()
vocabulary = defaultdict(list)
for raw, correct, group in rows:
    if group.endswith('reading'):
        readings[raw].add(correct)
        vocabulary[len(correct)].append(correct)
    if raw == correct:
        known.add(correct)

for raw, correct, group in rows:
    groups[group] += 1
    if group.endswith('reading'):
        # Reading-conditioned ranking against a decoy, never label a homophone as wrong.
        pool = vocabulary[len(correct)]
        decoy = pool[rng.randrange(len(pool))]
        if decoy not in readings[raw]:
            add('', raw + '/' + decoy, raw + '/' + correct, '')
        else:
            add('', raw + '/□', raw + '/' + correct, '')
        continue
    if raw == correct:
        if correct:
            decoy = correct[:-2] + correct[-2:][::-1]
            if decoy == correct or decoy in known:
                decoy = correct + '□'
            add('', decoy, correct, '')
    else:
        i = 0
        while i < min(len(raw), len(correct)) and raw[i] == correct[i]:
            i += 1
        end = 0
        while end < min(len(raw), len(correct))-i and raw[-end-1] == correct[-end-1]:
            end += 1
        left, right = raw[:i], raw[len(raw)-end:]
        bad, good = raw[i:len(raw)-end], correct[i:len(correct)-end]
        add(left,bad,good,right)
        if han(bad) and han(good):
            for side, cue in [('L',left[-1:]),('R',right[:2])]:
                if cue and all(han(c) for c in cue):
                    anchors[bad][good].add(side+cue)
    # Learn explicit keep decisions for either character in well-formed target text.
    for i, c in enumerate(correct):
        if c in '在再':
            add(correct[:i], '在' if c == '再' else '再', c, correct[i+1:])

for epoch in range(4):
    rng.shuffle(pairs)
    for bad, good in pairs:
        margin = sum(weights[i] for i in good) - sum(weights[i] for i in bad)
        step = 0.12 / (1+math.exp(min(margin,40)))
        for i in good:
            weights[i] += step
        for i in bad:
            weights[i] -= step

# Dense signed bytes give bounded lookup time and storage independent of corpus size.
scale = max(abs(w) for w in weights)/127
encoded = base64.b64encode(bytes(round(w/scale)%256 for w in weights)).decode()
data = dict(scale=scale, weights=encoded, anchors={a:{b:sorted(cues) for b,cues in bs.items() if cues}
    for a,bs in anchors.items()})
out = ROOT/'src/data/context-model.json'
out.write_text(json.dumps(data,ensure_ascii=False,separators=(',',':'))+'\n')
print(dict(groups), len(pairs), 'comparisons per epoch;',out.stat().st_size,'bytes')
