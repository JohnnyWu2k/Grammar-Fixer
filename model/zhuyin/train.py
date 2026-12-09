"""Fit a pairwise linear ranker on held-out lexical alternatives from training articles."""
import hashlib
import json
import math
from pathlib import Path
import random
import subprocess

ROOT = Path(__file__).resolve().parents[2]
WORK = ROOT / "model/.corpus"
SEED = 4028


def main():
    rows = subprocess.check_output(["bun", "model/zhuyin/ranker-data.ts"], cwd=ROOT, text=True)
    groups = [json.loads(row) for row in rows.splitlines()]
    comparisons = []
    for group in groups:
        for is_right, right in group:
            if not is_right:
                continue
            for is_correct, wrong in group:
                if not is_correct:
                    comparisons.append([a - b for a, b in zip(right, wrong)])
    if not comparisons:
        raise ValueError("No positive/negative comparisons in training")
    width = len(comparisons[0])
    scales = [max(1, math.sqrt(sum(pair[i] ** 2 for pair in comparisons) / len(comparisons)))
              for i in range(width)]
    rows = [[value / scale for value, scale in zip(pair, scales)] for pair in comparisons]
    # Center regularization on the existing dictionary score. Features have
    # different scales, so regularize in normalized feature space.
    prior = [scales[0], *([0.] * (width - 1))]
    weights = prior[:]
    rng = random.Random(SEED)
    for epoch in range(10):
        rng.shuffle(rows)
        rate = 0.018 / math.sqrt(1 + epoch)
        for pair in rows:
            margin = sum(weight * value for weight, value in zip(weights, pair))
            step = rate / (1 + math.exp(min(40, max(-40, margin))))
            for j in range(width):
                weights[j] += step * pair[j] - rate * 0.025 * (weights[j] - prior[j])
    output = json.dumps([round(weight / scale, 6) for weight, scale in zip(weights, scales)],
                        separators=(",", ":")) + "\n"
    destination = ROOT / "src/data/zhuyin-ranker.json"
    destination.write_text(output)
    report = {"trainingCases": len(groups), "pairwiseComparisons": len(comparisons),
              "epochs": 10, "bytes": len(output), "sha256": hashlib.sha256(output.encode()).hexdigest()}
    (WORK / "zhuyin-ranker-report.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
