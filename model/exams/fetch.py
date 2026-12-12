"""Cache the public exam and book sources. Refuse changed files."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys

HERE = Path(__file__).resolve().parent
if sys.argv[1:] == ["--legal"]:
    HERE = HERE.parent / "legal"
elif sys.argv[1:] == ["--public"]:
    HERE = HERE.parent / "public"
RAW = HERE.parent / ".corpus" / HERE.name / "raw"
RAW.mkdir(parents=True, exist_ok=True)
sources = json.loads((HERE / "sources.json").read_text())
for name, item in sources.items():
    target = RAW / name
    path = target if target.exists() else target.with_suffix(".partial")
    if path != target:
        subprocess.run(["curl", "-fsSL", "--max-time", "120", "--retry", "2",
                        "-o", str(path), item["url"]], check=True)
    with path.open("rb") as source:
        if hashlib.file_digest(source, "sha256").hexdigest() != item["sha256"]:
            raise ValueError(f"Expected the archived revision of {name}. Check sources.json.")
    if path != target:
        path.replace(target)
print(f"Verified {len(sources)} sources")
