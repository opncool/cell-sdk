"""Check a downloaded caller skill against its discovery index. No network access."""
import hashlib
import json
from pathlib import Path
import sys

if len(sys.argv) != 3:
    sys.exit("Usage: python3 check_skill.py index.json skill.zip")
try:
    entry, = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))["skills"]
    digest = "sha256:" + hashlib.sha256(Path(sys.argv[2]).read_bytes()).hexdigest()
    if (entry["type"] != "archive" or entry["url"] != "../../_cell/skill.zip"
            or entry["digest"] != digest):
        raise ValueError
except (OSError, KeyError, TypeError, ValueError):
    sys.exit("Missing or inconsistent evidence. Fetch both files again from the trusted Cell.")
print(digest)
