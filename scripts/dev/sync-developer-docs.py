#!/usr/bin/env python3
"""Derive task-sized skill references and compile handbook examples with the kit SDK."""

import argparse
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "docs/development.md"
SKILL = ROOT / "skills/cell"
REFERENCES = SKILL / "references"
HEADER = "<!-- Generated from docs/development.md by scripts/dev/sync-developer-docs.py. Edit the source handbook. -->\n\n"

# The first guide also serves the website's first-cell, first-setup and first-cloud links.
TOPICS = (
    ("development", None), ("setup", "platforms"), ("http-and-mcp", "self-description"),
    ("configuration", "project-config"), ("cli", "commands"), ("identity", "application-identity"),
    ("cloud", "cloud"), ("runtime", "runtime"), ("postgres", "external-postgres"), ("storage", "managed-resources"),
    ("checkout", "resources-live"), ("data-models", "resource-selection"),
    ("transactions", "resource-examples"), ("settings-and-evolution", "config-local-cloud-example"),
    ("resource-api", "resource-interfaces"), ("api-and-mcp", "management-api"),
    ("troubleshooting", "troubleshooting"),
)
ANCHOR = re.compile(r'^<a id="([a-z0-9-]+)"></a>$', re.M)


def check_snippets(source, programs):
    """Check syntax only. A handbook command must never be executed by verification."""
    commands = {"sh": ["sh", "-n"], "js": ["node", "--input-type=module", "--check"]}
    blocks = list(re.finditer(r"^```([a-z0-9]+)\n(.*?)^```$", source, re.M | re.S))
    if len(blocks) * 2 != len(re.findall(r"^```", source, re.M)):
        raise ValueError("unclosed or unlabelled handbook code block")
    for block in blocks:
        language, text = block.groups()
        line = source.count("\n", 0, block.start()) + 1
        if language == "json":
            try:
                json.loads(text)
            except json.JSONDecodeError as error:
                raise ValueError(f"invalid JSON at handbook line {line + error.lineno}") from error
        elif programs and language in commands:
            result = subprocess.run(commands[language], text=True, input=text, capture_output=True, timeout=15)
            if result.returncode:
                raise ValueError(f"invalid {language} example at handbook line {line}")


def topics(source):
    owners = {}
    anchors = {}
    for match in ANCHOR.finditer(source):
        key = match[1]
        if key in anchors:
            raise ValueError(f"duplicate handbook anchor #{key}")
        anchors[key] = match.start()
    starts = [anchors[key] if key else 0 for _, key in TOPICS] + [len(source)]
    if starts != sorted(starts):
        raise ValueError("handbook topics are out of order")
    sections = {}
    for i, (topic, _) in enumerate(TOPICS):
        name = topic + ".md"
        sections[name] = source[starts[i]:starts[i+1]].strip()
        owners.update({key: name for key in ANCHOR.findall(sections[name])})

    rendered = {}
    for name, section in sections.items():
        def link(m):
            key = m[1]
            target = owners[key]
            return f"]({'' if target == name else target}#{key})"
        section = re.sub(r"\]\(#([a-z0-9-]+)\)", link, section)
        # A separately installed skill has no sibling kit. Keep exact kit-relative
        # paths as instructions without creating broken local Markdown links.
        section = re.sub(r"\[([^\]]+)\]\(\.\./(examples/[^)]+)\)", r"\1 (`\2`)", section)
        if name != "development.md":
            section = re.sub(r"^#{2,4} ", "# ", section, count=1, flags=re.M)
        rendered[name] = HEADER + section + "\n"

    entry = (SKILL / "SKILL.md").read_text(encoding="utf-8")
    linked = set()
    for name, anchor in re.findall(r"\]\(references/([a-z0-9-]+\.md)(?:#([a-z0-9-]+))?\)", entry):
        if name not in rendered or (anchor and owners.get(anchor) != name):
            raise ValueError(f"unknown skill reference {name}#{anchor}")
        linked.add(name)
    if missing := rendered.keys() - linked:
        raise ValueError(f"skill entry does not link to {sorted(missing)}")
    return rendered


def check_rust(source):
    # Use the public example's locked dependencies in both repository layouts.
    sdk_root = ROOT / "platform" if (ROOT / "platform/Cargo.toml").is_file() else ROOT
    checkout = ROOT / "examples/checkout"
    examples = list(re.finditer(r"^```rust\n(.*?)^```$", source, re.M | re.S))
    if not examples:
        raise ValueError("no Rust examples found")
    local = ROOT / ".local"
    local.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=local) as temp:
        root = Path(temp)
        (root / "src").mkdir()
        (root / "src/lib.rs").write_text("", encoding="utf-8")
        shutil.copyfile(checkout / "Cargo.lock", root / "Cargo.lock")
        manifest = (checkout / "Cargo.toml").read_text(encoding="utf-8")
        sdk = sdk_root / "crates/cell-sdk"
        manifest = manifest.replace(json.dumps(os.path.relpath(sdk, checkout).replace(os.sep, "/")),
                                    json.dumps(os.path.relpath(sdk, root))) + "\n[workspace]\n"
        for match in examples:
            name = f"line_{source.count(chr(10), 0, match.start()) + 1}"
            (root / f"{name}.rs").write_text("#![allow(dead_code)]\n" + match[1], encoding="utf-8")
            manifest += f'\n[[example]]\nname="{name}"\npath="{name}.rs"\ncrate-type=["cdylib"]\n'
        (root / "Cargo.toml").write_text(manifest, encoding="utf-8")
        subprocess.run(["cargo", "check", "--locked", "--target", "wasm32-wasip2", "--examples",
                        "--manifest-path", root / "Cargo.toml", "--target-dir", local / "handbook-target"],
                       cwd=sdk_root, check=True, timeout=300)
    print(f"Checked {len(examples)} Rust examples against the Wasm SDK.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--write", action="store_true", help="regenerate skill topics")
    mode.add_argument("--check", action="store_true", help="verify generated topics (default)")
    parser.add_argument("--check-examples", action="store_true",
                        help="check shell and JavaScript syntax and compile Rust blocks for Wasm")
    args = parser.parse_args()
    source = SOURCE.read_text(encoding="utf-8")
    check_snippets(source, args.check_examples)
    if args.check_examples:
        check_rust(source)
    expected = topics(source)
    if extra := {p.name for p in REFERENCES.glob("*.md")} - expected.keys():
        raise ValueError(f"unexpected reference files, review before removing them: {sorted(extra)}")
    stale = []
    for name, text in expected.items():
        path = REFERENCES / name
        if path.is_file() and path.read_text(encoding="utf-8") == text:
            continue
        if args.write:
            REFERENCES.mkdir(parents=True, exist_ok=True)
            path.write_text(text, encoding="utf-8")
        else:
            stale.append(name)
    if stale:
        raise ValueError(f"stale topics {stale}. Run python3 scripts/dev/sync-developer-docs.py --write")
    print(f"Verified {len(expected)} generated skill topics.")


if __name__ == "__main__":
    try:
        main()
    except (KeyError, ValueError) as exc:
        sys.exit(f"Invalid handbook or skill link: {exc}")
