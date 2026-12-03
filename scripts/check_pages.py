#!/usr/bin/env python3
"""Validate the static Owlbear extension before publishing to GitHub Pages."""
from pathlib import Path
import json
import sys

ROOT = Path(__file__).resolve().parents[1]
BASE_URL = "https://psaa00.github.io/asmodae-temptation-tracker/"
REQUIRED_FILES = ("index.html", "main.js", "style.css", "icon.svg", "manifest.json")

missing = [name for name in REQUIRED_FILES if not (ROOT / name).is_file()]
if missing:
    print("Missing required files: " + ", ".join(missing), file=sys.stderr)
    raise SystemExit(1)

try:
    manifest = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))
except (OSError, json.JSONDecodeError) as exc:
    print(f"Cannot read manifest.json: {exc}", file=sys.stderr)
    raise SystemExit(1)

if manifest.get("manifest_version") != 1:
    raise SystemExit("manifest.json must target manifest_version 1")

urls = [manifest.get("icon"), manifest.get("action", {}).get("icon"), manifest.get("action", {}).get("popover")]
for url in urls:
    if not isinstance(url, str) or not url.startswith(BASE_URL):
        raise SystemExit(f"Manifest URL must begin with {BASE_URL}; got: {url!r}")

version = str(manifest.get("version", "")).strip()
if not version:
    raise SystemExit("manifest.json must include a non-empty version")

html = (ROOT / "index.html").read_text(encoding="utf-8")
for asset in ("main.js", "style.css"):
    needle = f"./{asset}?v={version}"
    if needle not in html:
        raise SystemExit(f"index.html is missing cache-versioned asset reference: {needle}")

for manifest_name in ("manifest.json", "manifest-local.json"):
    local_manifest = json.loads((ROOT / manifest_name).read_text(encoding="utf-8"))
    if str(local_manifest.get("version", "")) != version:
        raise SystemExit(f"{manifest_name} version does not match manifest.json")

print("GitHub Pages package checks passed.")
