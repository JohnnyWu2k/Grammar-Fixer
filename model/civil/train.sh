#!/usr/bin/env bash
# Run at the project root from the previous checkpoint with its corpus cache.
set -euo pipefail
work=model/.corpus/civil
python model/civil/prepare_civil.py
python model/civil/validate.py
bun model/civil/evaluate.ts --freeze >model/civil/before.json
{
  bun model/recall/features.ts
  bun model/recall/features.ts --civil
} | OMP_NUM_THREADS=2 python model/recall/fit.py
bun model/recall/calibrate.ts >"$work/dev.json"
bun model/recall/calibrate.ts --news >"$work/local.json"
python model/recall/select.py --civil
bun model/civil/evaluate.ts >model/civil/after.json
GRAMMEND_FROZEN_HAN_PAIRS="${MIXED:?Set MIXED to the frozen multisource-zh.json}" bun model/wiki/evaluate.ts test >model/civil/mixed.jsonl
