"""Choose the English update on two development sets only. Preserve the prior binary in cache."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
ASSET = ROOT / "src/data/english-context.bin"
WORK = ROOT / "model/.corpus/exams/versions"
BASE = WORK / "base.bin"
WORK.mkdir(exist_ok=True)
if not BASE.exists():
    shutil.copyfile(ASSET, BASE)
if hashlib.sha256(BASE.read_bytes()).hexdigest() != json.loads((HERE.parent / "taiwan/verbs.json").read_text())["sha256"]:
    raise ValueError("Expected Taiwan checkpoint")
results = []
try:
    for rate in [0, 0.0001, 0.00015, 0.0002, 0.00025, 0.00035, 0.0005, 0.00075, 0.0015, 0.003, 0.006]:
        shutil.copyfile(BASE, ASSET)
        env = dict(os.environ, GRAMMEND_EXAMS="1", GRAMMEND_EXAM_RATE=str(rate), ENGLISH_LEARNED_ONLY="1")
        if rate:
            subprocess.run(["bun", "model/english/train-verbs.ts", "1"], env=env, cwd=ROOT, check=True, stdout=subprocess.DEVNULL)
            shutil.copyfile(ASSET, WORK / f"{rate}.bin")
            shutil.copyfile(HERE / "verbs.json", WORK / f"{rate}.json")
        row = dict(rate=rate)
        for name, flag in [("mixed", "0"), ("taiwan", "1")]:
            env["GRAMMEND_TAIWAN"] = flag
            raw = subprocess.check_output(["bun", "model/english/evaluate.ts", "dev"], env=env, cwd=ROOT)
            score = json.loads(raw)["combined"]
            row[name] = {k: score[k] for k in ["total", "exactFirst", "flaggedClean"]}
        row["score"] = sum((row[k]["exactFirst"] - row[k]["flaggedClean"]) / row[k]["total"]
                           for k in ("mixed", "taiwan")) / 2
        print(row, flush=True)
        results.append(row)
    # Zero is a reference only. Compare nonzero rates for the requested continuation.
    best = max(results[1:], key=lambda row: row["score"])["rate"]
    (HERE / "english-dev.json").write_text(json.dumps(dict(selected=best, runs=results), indent=2) + "\n")
    shutil.copyfile(WORK / f"{best}.bin", ASSET)
    shutil.copyfile(WORK / f"{best}.json", HERE / "verbs.json")
except BaseException:
    shutil.copyfile(BASE, ASSET)
    raise
