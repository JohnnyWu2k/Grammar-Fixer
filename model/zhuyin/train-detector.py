"""Train the contextual keyboard detector on train-only positives and simulated negatives."""
from collections import Counter
import hashlib
import json
import math
from pathlib import Path
import random
import subprocess

ROOT = Path(__file__).resolve().parents[2]
WORK = ROOT / "model/.corpus"
THRESHOLD = 1.9


def main():
    raw = subprocess.check_output(["bun", "model/zhuyin/detector-data.ts"], cwd=ROOT, text=True)
    rows = [json.loads(line) for line in raw.splitlines()]
    counts = Counter(target for target, _ in rows)
    if not counts[0] or not counts[1]:
        raise RuntimeError("Missing positive or negative detector samples")
    width = len(rows[0][1])
    scales = [max(0.25, math.sqrt(sum(row[1][i] ** 2 for row in rows) / len(rows))) for i in range(width)]
    fit = [(target, [x / scale for x, scale in zip(features, scales)]) for target, features in rows]
    weights = [0.] * width
    rng = random.Random(809102)
    for epoch in range(18):
        rng.shuffle(fit)
        rate = 0.025 / math.sqrt(1 + epoch)
        for target, features in fit:
            logit = sum(weight * value for weight, value in zip(weights, features))
            prediction = 1 / (1 + math.exp(min(40, max(-40, -logit))))
            step = (target - prediction) * len(rows) / (2 * counts[target])
            for i, value in enumerate(features):
                weights[i] += rate * (step * value - 0.005 * weights[i])
    artifact = ROOT / "src/data/zhuyin-detector.json"
    payload = {"weights": [round(weight / scale, 6) for weight, scale in zip(weights, scales)],
               "threshold": THRESHOLD}
    artifact.write_text(json.dumps(payload, separators=(",", ":")) + "\n")
    report = {"trainPositive": counts[1], "trainNegative": counts[0], "epochs": 18,
              "bytes": artifact.stat().st_size, "sha256": hashlib.sha256(artifact.read_bytes()).hexdigest()}
    (WORK / "zhuyin-detector-report.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report))


if __name__ == "__main__":
    main()
