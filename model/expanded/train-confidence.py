"""Learn how often each proposed verb replacement restores a synthetic example."""
import gzip
import hashlib
import json
from pathlib import Path
import subprocess

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
WORK = ROOT / "model/.corpus/expanded/english"
with (WORK / "confidence.jsonl").open("rb") as source:
    checksum = hashlib.file_digest(source, "sha256").hexdigest()
with subprocess.Popen(["bun", "model/expanded/confidence-data.ts"], cwd=ROOT, stdout=subprocess.PIPE) as process:
    rows = np.asarray([json.loads(line) for line in process.stdout], dtype=np.float32)
    if process.wait():
        raise RuntimeError("English feature extraction failed")
labels = rows[:, 0]
features = rows[:, 1:]
mean = features.mean(axis=0)
scale = np.maximum(features.std(axis=0), 0.1)
matrix = np.ascontiguousarray((features - mean) / scale)
weights = np.zeros(matrix.shape[1], dtype=np.float32)
intercept = 0.0
for epoch in range(350):
    logits = (matrix @ weights + intercept).clip(-25, 25)
    error = 1 / (1 + np.exp(-logits)) - labels
    weights -= 0.3 * (matrix.T @ error / len(error) + 0.002 * weights)
    intercept -= 0.3 * float(error.mean())
weights /= scale
result = dict(weights=weights.round(7).tolist(), intercept=float(intercept - mean @ weights), threshold=0)
asset = ROOT / "src/data/english-verb-confidence.json"
asset.write_text(json.dumps(result, separators=(",", ":")) + "\n")
report = dict(examples=len(labels), hits=int(labels.sum()), sourceSha256=checksum)
(ROOT / "model/expanded/confidence.json").write_text(json.dumps(report, indent=2) + "\n")
(ROOT / "public/english-context-articles.txt.gz").write_bytes(
    gzip.compress((WORK / "all-articles.txt").read_bytes(), mtime=0))
print(report)
