"""Select a verb policy on independent development data using browser inference."""
import json
import os
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "model/expanded"
baseline = json.loads((OUT / "english-dev-before.jsonl").read_text())["combined"]
trials = []
for context, cue, runner in [
    (3.3, 1.45, 0.75), (3.1, 1.45, 0.75), (3.5, 1.1, 0.6),
    (3.3, 1.0, 0.55), (3.1, 1.0, 0.6), (3.6, 1.0, 0.5),
    (3.8, 1.1, 0.6), (3.3, 0.9, 0.4),
]:
    policy = dict(contextMargin=context, cueMargin=cue, runnerUpMargin=runner)
    env = dict(os.environ, ENGLISH_LEARNED_ONLY="1", ENGLISH_DEV_POLICY=json.dumps(policy))
    data = subprocess.check_output(["bun", "model/english/evaluate.ts", "dev"], cwd=ROOT, env=env)
    result = json.loads(data)["combined"]
    result["policy"] = policy
    trials.append(result)
    print(policy, result["exactFirst"], result["flaggedClean"], result["wrongEdits"], flush=True)

eligible = [trial for trial in trials if trial["flaggedClean"] <= baseline["flaggedClean"]
            and trial["wrongEdits"] <= baseline["wrongEdits"]]
if not eligible:
    raise ValueError("No policy passed the previous development error budgets")
best = max(eligible, key=lambda t: (t["exactFirst"], -t["wrongEdits"]))
(OUT / "english-dev.json").write_text(json.dumps(dict(selected=best, trials=trials), indent=2) + "\n")
