# Grammend English correction data

## Assignment

Build labelled data that helps Grammend locate missed English verb errors and choose the right replacement. Start with tense, aspect, subject–verb agreement, and other verb-form errors. Spelling contributions are welcome when they exercise contextual choices or valid words commonly misidentified as typos.

Work on one tractable category or source slice at a time. For a first contribution, submit a small pilot that a reviewer can inspect. Include clear edit cases and hard keep cases for the same grammatical distinction. Once the labels are consistent, scale using the same documented method and source partition.

## Collect and label

1. Read `README.md`, `schemas/record-v1.schema.json`, and the 14 starter rows in `data/examples.jsonl`.
2. Use public material with compatible reuse terms, or write original examples. Record the original source, stable group, license, and snapshot when available. Use the pinned Wikipedia collector for candidate discovery. Its output is outside the labelled dataset.
3. Review the complete sentence. For an edit case, mark the smallest necessary spans and give a corrected sentence that preserves meaning. For a keep case, preserve the exact sentence. Skip unresolved ambiguities, or preserve a valid interpretation only when it is supported by enough context. Keep natural observed errors, authored pairs, and synthetic corruptions identifiable through `origin`.
4. Include hard negatives that share the surface pattern of the positive examples. Cover possessive `have`, legitimate passive forms, subjunctives, counterfactual `were`, reported speech, alternative tenses with a different intended meaning, mixed subject–verb number, and valid regional spellings.
5. Exclude personal drafts, credentials, private messages, identifying details that are unnecessary to the example, and sources without documented reuse terms. A public URL alone does not establish permission to include a transcript or post. Do not copy the team's blind benchmark into this public branch.

For synthetic cases, record the corruption method and seed in the batch submission. Review automatically generated labels before publishing or evaluating them. Keep their origin marked as synthetic. A grammatical sentence with a changed meaning is not automatically a positive correction.

## Keep splits and counts trustworthy

- Use one `source.group` for all sentences from an article or for all versions of a self-authored template. Preserve the group across batches and snapshots. The validator assigns train or development by group.
- Deduplicate IDs and normalized original/corrected pairs against the other batches you have. Review near duplicates and conflicting labels before requesting review. Do not count every cosmetic rewrite of a template as diverse evidence.
- Report accepted edits, keep cases, exclusions, and counts by category and origin. Report a sample of the hardest decisions, the provenance, and how to reproduce the batch.
- Keep collected text and temporary files under `.local/`. Place small, reviewed JSONL batches in `data/batches/`. For large batches, use a stable HTTPS artifact and submit its manifest under `data/manifests/`. Confirm the artifact is accessible to reviewers and verify its SHA-256 before submitting. Keep app code and weights in the model branch.

## Before handoff

Run `python tools/dataset.py validate data/examples.jsonl PATH_TO_YOUR_BATCH`, replacing the path, and include the output summary. For a bulk artifact, also run `python tools/dataset.py verify MANIFEST ARTIFACT`. Open a contribution PR targeting `data/english-correction-corpus` when you have authorization to publish the change. Report your branch, category, source, batch counts, and validation results. Leave app branches, deployment, and model promotion to the corresponding authorized tasks.
