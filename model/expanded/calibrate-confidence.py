"""Find the most permissive confidence threshold within both development budgets."""
import json
import os
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "model/expanded"
asset = ROOT / "src/data/english-verb-confidence.json"
model = json.loads(asset.read_text())
baseline = json.loads((OUT / "english-dev-before.jsonl").read_text())["combined"]
trials = []
low, high = -60, 120
while low <= high:
    mid = (low + high) // 2
    policy = dict(contextMargin=0.5, cueMargin=0.5, runnerUpMargin=0.1, minimumConfidence=mid / 20)
    env = dict(os.environ, ENGLISH_LEARNED_ONLY="1", ENGLISH_DEV_POLICY=json.dumps(policy))
    data = subprocess.check_output(["bun", "model/english/evaluate.ts", "dev"], cwd=ROOT, env=env)
    result = json.loads(data)["combined"]
    result["threshold"] = policy["minimumConfidence"]
    trials.append(result)
    print(mid / 20, result["exactFirst"], result["flaggedClean"], result["wrongEdits"], flush=True)
    if result["flaggedClean"] <= baseline["flaggedClean"] and result["wrongEdits"] <= baseline["wrongEdits"]:
        high = mid - 1
    else:
        low = mid + 1
eligible = [r for r in trials if r["flaggedClean"] <= baseline["flaggedClean"] and r["wrongEdits"] <= baseline["wrongEdits"]]
best = max(eligible, key=lambda r: (r["exactFirst"], -r["wrongEdits"]))
if best["exactFirst"] < json.loads((OUT / "english-dev.json").read_text())["selected"]["exactFirst"]:
    raise RuntimeError("Confidence head did not beat the margin-only policy")
model["threshold"] = best["threshold"]
asset.write_text(json.dumps(model, separators=(",", ":")) + "\n")
(OUT / "confidence-dev.json").write_text(json.dumps(dict(selected=best, trials=trials), indent=2) + "\n")
