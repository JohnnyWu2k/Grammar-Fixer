#!/bin/bash
set -eu
export ENGLISH_LEARNED_ONLY=1
{
  for cases in model/.corpus/global/test.jsonl "${MIXED_EN:-../Grammend-cross-domain/model/.corpus/english/cases-test.jsonl}" model/.corpus/taiwan/en/cases-test.jsonl model/.corpus/exams/en/cases-test.jsonl; do
    GRAMMEND_MULTISOURCE_ENGLISH_CASES="$cases" bun model/english/evaluate.ts test
  done
  bun model/english/evaluate.ts test
  bun model/english/evaluate.ts handwritten
  bun model/english/evaluate.ts dev
} > "model/uk/$1.jsonl"
