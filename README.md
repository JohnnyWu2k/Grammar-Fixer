# Grammend English correction data

This branch hosts the English data contribution kit. The first priority is improving recall for tense, aspect, agreement, and verb-form errors. Use [AGENTS.md](AGENTS.md) for the collector and labelling assignment.

Start your contribution branch from `data/english-correction-corpus` and target that branch when submitting a data PR. For a standalone checkout:

```sh
git clone --single-branch --branch data/english-correction-corpus https://github.com/JohnnyWu2k/Grammar-Fixer.git Grammend-Datasets
cd Grammend-Datasets
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python tools/dataset.py validate data/examples.jsonl
```

## Record format

A batch is UTF-8 JSON Lines with one complete record per line. Use [the v1 schema](schemas/record-v1.schema.json) and [the starter records](data/examples.jsonl).

| Field | Meaning |
| --- | --- |
| `schema_version` | `1` |
| `id` | Stable, unique lowercase ID. Prefix batch IDs with a contributor or project slug. |
| `category` | `tense`, `aspect`, `agreement`, `verb_form`, or `spelling` |
| `label` | `edit` requires a real correction. `keep` preserves valid input. |
| `origin` | `authored` for original human-written examples, `observed` for a documented real case, `synthetic` for generated perturbations. |
| `input`, `corrected` | Full original and corrected strings. Provide enough context to judge the choice. |
| `edits` | Ordered, non-overlapping spans with `start` inclusive and `end` exclusive in UTF-16 code units, measured on `input`. Each span has a `replacement`. A keep row has an empty list. |
| `source` | Provider slug, stable group, license identifier, and source URL and snapshot as applicable. Use `wikipedia:en:<page-id>` for English Wikipedia and `authored:<contributor>:<template-family>` for related originals and variants. |

Applying edits must reproduce `corrected` exactly. Shared groups always get the same partition. The first eight bytes of SHA-256 of the UTF-8 group, interpreted big-endian modulo 100, assign buckets 0–9 to development and the remainder to training. Reviewers retain a separate blind benchmark outside the public contribution branch. Validation checks pair duplicates and IDs across all supplied files, so validate the candidate batch together with the existing batches you have downloaded.

## Collect candidate sentences

Install the optional Parquet reader. The collector fetches a verified bulk file from a fixed English Wikipedia snapshot, partitions by article, and saves unreviewed candidates with source metadata. Use different pairs of shard and partition to divide work. The cue hints help find examples for review. A review assigns the final label, original/corrected pair, and exact spans.

```sh
python -m pip install -r requirements-collector.txt
python tools/collect_wikipedia.py --shard 22 --partitions 4 --partition 0 \
  --focus aspect --limit 500 --out .local/aspect-pilot.candidates.jsonl
```

Supported shards are 22, 28, and 35 and are about 190–225 MB each. `--parquet` can use a downloaded copy with the same checksum. Keep downloads and candidate outputs under `.local/`. Wikipedia snapshot provenance is attached per row. Check the source's reuse terms before publishing a derived batch and carry over attribution. The starter rows and tooling use the repository MIT license. [Pinned English Wikipedia snapshot](https://huggingface.co/datasets/wikimedia/wikipedia/tree/ad5752b5e625abfcdeefe5ae0ad2c3721c4b2619/20231101.en)

## Store and verify a batch

Put small review batches in `data/batches/<batch-id>.jsonl`. For large batches, keep the compressed payload at the stable HTTPS URL supplied to the packer and commit the generated manifest to `data/manifests/`. The manifest records the artifact hash, byte length, accepted rows, labels, categories, origins, licenses, and calculated splits.

```sh
python tools/dataset.py validate data/examples.jsonl .local/aspect-pilot.jsonl
python tools/dataset.py pack .local/aspect-pilot.jsonl .local/aspect-pilot.jsonl.gz \
  .local/aspect-pilot.manifest.json --artifact-url https://example.org/datasets/aspect-pilot-v1.jsonl.gz
python tools/dataset.py verify .local/aspect-pilot.manifest.json .local/aspect-pilot.jsonl.gz
```

The example URL shows the format. Use a real versioned artifact URL before committing a manifest. Include the collection command or authoring method, review approach, and validation summary with the submission.

## Training handoff

The app and existing training code live on `codex/zh-tw-homophone-model`. Train from a pinned dataset branch commit and artifact hashes, then report model results and candidate coverage by error type on the same evaluation set. The existing English trainer still reads its Wikipedia corpus format. A future training change must explicitly load these labelled v1 records and pass their train/development partitions onward. [Current English training program](https://github.com/JohnnyWu2k/Grammar-Fixer/tree/codex/zh-tw-homophone-model/model/english)
