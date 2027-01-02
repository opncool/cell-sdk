"""Compare an approved private Cell's current state on stdin with a package."""
import argparse
import json
from pathlib import Path
import re
import sys
from uuid import UUID


def active_version(space_id, cell_id, pack, live):
    cell = live["cell"]
    release = live["active_release"]
    version = release["version_seq"]
    if not (cell["space_id"] == str(space_id) and cell["id"] == release["cell_id"] == str(cell_id)
            and cell["name"] == pack["cell"] and isinstance(pack["cell"], str) and pack["cell"]
            and release["status"] == "published"
            and cell["auth_mode"] == "private" and cell["status"] == "active"
            and type(version) is int and version > 0 and type(cell["active_version_seq"]) is int
            and version == cell["active_version_seq"]
            and cell["active_release_id"] == release["id"] == str(UUID(release["id"]))):
        raise ValueError
    for key in ("wasm_sha256", "description_sha256"):
        if not re.fullmatch("[0-9a-f]{64}", pack[key]) or pack[key] != release[key]:
            raise ValueError
    return version


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("space_id", type=UUID)
    parser.add_argument("cell_id", type=UUID)
    parser.add_argument("pack", type=Path)
    args = parser.parse_args()
    try:
        result = active_version(args.space_id, args.cell_id,
                                json.loads(args.pack.read_text(encoding="utf-8")), json.load(sys.stdin))
    except (OSError, KeyError, TypeError, ValueError, AttributeError):
        sys.exit("Cannot confirm this release. Review the target, package and current state.")
    print(f"Active private release {result} matches the package.")
