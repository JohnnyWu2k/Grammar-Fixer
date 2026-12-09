"""Validate, package, and verify labelled Grammend data."""
import argparse
from collections import Counter
import gzip
import hashlib
import json
from pathlib import Path
import shutil
import sys
from urllib.parse import urlsplit

from jsonschema import Draft202012Validator

ROOT = Path(__file__).resolve().parents[1]
SCHEMA = json.loads((ROOT / "schemas/record-v1.schema.json").read_text(encoding="utf-8"))
VALIDATOR = Draft202012Validator(SCHEMA)


def sha256(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def split_group(group):
    key = hashlib.sha256(group.encode("utf-8")).digest()
    return "dev" if int.from_bytes(key[:8], "big") % 100 < 10 else "train"


def normalize(text):
    return " ".join(text.casefold().split())


def validate_record(record):
    failure = next(VALIDATOR.iter_errors(record), None)
    if failure is not None:
        raise ValueError(f"{failure.json_path}: {failure.message}")
    source = record["source"]
    if source["provider"] == "wikipedia":
        if not source["group"].startswith("wikipedia:en:") or not source["group"][13:].isdigit():
            raise ValueError("English Wikipedia group must be wikipedia:en:<numeric page ID>")
        expected = f"https://en.wikipedia.org/?curid={source['group'][13:]}"
        if source["url"] != expected:
            raise ValueError("English Wikipedia article URL must match the page ID in source.group")
    original = record["input"]
    target = record["corrected"]
    edits = record["edits"]
    original.encode("utf-8")
    target.encode("utf-8")
    if not original.strip() or not target.strip():
        raise ValueError("Both sentences must contain non-whitespace text")
    if record["label"] == "keep":
        if original != target or edits:
            raise ValueError("A keep row must preserve input exactly and have an empty edits array")
        return
    if original == target or not edits:
        raise ValueError("An edit row must change the sentence with one or more edits")

    # Map browser offsets to Python code-point indices, excluding surrogate interiors.
    boundaries = {0: 0}
    offset = 0
    for i, character in enumerate(original, start=1):
        offset += 2 if ord(character) > 0xFFFF else 1
        boundaries[offset] = i
    pieces = []
    previous_start = -1
    previous_end = 0
    for edit in edits:
        start, end = edit["start"], edit["end"]
        if start <= previous_start or start < previous_end or end < start or start not in boundaries or end not in boundaries:
            raise ValueError("Edits must use ordered, non-overlapping UTF-16 boundaries in the input")
        lo, hi = boundaries[start], boundaries[end]
        replacement = edit["replacement"]
        if original[lo:hi] == replacement:
            raise ValueError("Edit makes no change")
        pieces.extend((original[boundaries[previous_end]:lo], replacement))
        previous_start, previous_end = start, end
    pieces.append(original[boundaries[previous_end]:])
    if "".join(pieces) != target:
        raise ValueError("Applying edits to input must reproduce corrected exactly")


def summarize(paths):
    ids = set()
    pairs = set()
    counts = Counter()
    for path in paths:
        opener = gzip.open if path.suffix == ".gz" else open
        with opener(path, "rt", encoding="utf-8") as stream:
            for number, line in enumerate(stream, start=1):
                try:
                    row = json.loads(line)
                    validate_record(row)
                    identity = row["id"]
                    pair = (normalize(row["input"]), normalize(row["corrected"]))
                    if identity in ids or pair in pairs:
                        raise ValueError("Duplicate record ID or normalized input/corrected pair")
                    ids.add(identity)
                    pairs.add(pair)
                    counts[("category", row["category"])] += 1
                    counts[("label", row["label"])] += 1
                    counts[("origin", row["origin"])] += 1
                    counts[("license", row["source"]["license"])] += 1
                    counts[("split", split_group(row["source"]["group"]))] += 1
                except ValueError as error:
                    raise ValueError(f"{path}:{number}: {error}") from error
    if not ids:
        raise ValueError("No labelled records")
    result = {"rows": len(ids)}
    for dimension in ("category", "label", "origin", "license", "split"):
        result[dimension] = {key: count for (group, key), count in sorted(counts.items()) if group == dimension}
    return result


def validate_url(url):
    parsed = urlsplit(url)
    if (parsed.scheme != "https" or not parsed.hostname or parsed.username is not None
            or parsed.password is not None or parsed.query or parsed.fragment):
        raise ValueError("Artifact URL must be a stable HTTPS URL without credentials, query, or fragment")


def manifest_for(artifact, url, summary):
    validate_url(url)
    return {"format_version": 1, "artifact_url": url, "sha256": sha256(artifact),
            "bytes": artifact.stat().st_size, **summary}


def pack(args):
    if args.input.suffix != ".jsonl" or not args.artifact.name.endswith(".jsonl.gz"):
        raise ValueError("Pack expects a plain .jsonl input and a .jsonl.gz artifact path")
    validate_url(args.artifact_url)
    summary = summarize([args.input])
    if args.artifact.exists() or args.manifest.exists():
        raise ValueError("Choose unused paths for the artifact and manifest")
    with args.artifact.open("xb") as output, gzip.GzipFile(fileobj=output, mode="wb", filename="", mtime=0) as compressed:
        with args.input.open("rb") as source:
            shutil.copyfileobj(source, compressed)
    return manifest_for(args.artifact, args.artifact_url, summary)


def verify(args):
    manifest = json.loads(args.manifest.read_text(encoding="utf-8"))
    if not isinstance(manifest, dict) or not isinstance(manifest.get("artifact_url"), str):
        raise ValueError("Invalid artifact manifest")
    if sha256(args.artifact) != manifest.get("sha256") or args.artifact.stat().st_size != manifest.get("bytes"):
        raise ValueError("Artifact SHA-256 or size does not match manifest")
    summary = summarize([args.artifact])
    if manifest_for(args.artifact, manifest["artifact_url"], summary) != manifest:
        raise ValueError("Manifest fields or counts do not match artifact")
    return summary


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    commands = cli.add_subparsers(dest="command", required=True)
    validate = commands.add_parser("validate")
    validate.add_argument("paths", nargs="+", type=Path)
    package = commands.add_parser("pack")
    package.add_argument("input", type=Path)
    package.add_argument("artifact", type=Path)
    package.add_argument("manifest", type=Path)
    package.add_argument("--artifact-url", required=True)
    check = commands.add_parser("verify")
    check.add_argument("manifest", type=Path)
    check.add_argument("artifact", type=Path)
    args = cli.parse_args()
    try:
        if args.command == "validate":
            result = summarize(args.paths)
        elif args.command == "pack":
            result = pack(args)
            with args.manifest.open("x", encoding="utf-8") as output:
                output.write(json.dumps(result, indent=2) + "\n")
        else:
            result = verify(args)
        print(json.dumps(result, indent=2))
    except (OSError, ValueError) as error:
        print(error, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
