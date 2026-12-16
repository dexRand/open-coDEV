#!/usr/bin/env python3
"""Generate the open-coDEV Shop catalogs from the source manifests."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

VERSION = 1


def fail(message: str) -> None:
    print(f"error: {message}", file=sys.stderr)
    raise SystemExit(2)


def load_json(path: Path) -> dict:
    if not path.is_file():
        fail(f"missing manifest: {path}")
    try:
        with path.open(encoding="utf-8") as handle:
            data = json.load(handle)
    except (OSError, json.JSONDecodeError) as error:
        fail(f"invalid manifest {path}: {error}")
    if not isinstance(data, dict):
        fail(f"manifest is not an object: {path}")
    return data


def source_path(root: Path, path: Path) -> str:
    return path.relative_to(root).as_posix()


def language_catalog(root: Path) -> list[dict]:
    entries = []
    seen = set()
    for manifest in sorted((root / "languages").glob("*/language.json")):
        data = load_json(manifest)
        ident = data.get("id") or manifest.parent.name
        if not isinstance(ident, str) or not ident:
            fail(f"invalid language id: {manifest}")
        if ident in seen:
            fail(f"duplicate language id: {ident}")
        seen.add(ident)
        entries.append(
            {
                "id": ident,
                "name": data.get("name", ident),
                "description": data.get("description", ""),
                "default": bool(data.get("default", False)),
                "extensions": data.get("extensions", []),
                "settings": data.get("settings"),
                "snippets": data.get("snippets", []),
                "template": data.get("template"),
                "prerequisites": data.get("prerequisites", []),
                "source": source_path(root, manifest),
            }
        )
    if not entries:
        fail("no language manifests found")
    return sorted(entries, key=lambda item: item["id"])


def mcp_catalog(root: Path) -> list[dict]:
    data = load_json(root / "mcp" / "catalog.json")
    servers = data.get("servers")
    if not isinstance(servers, list):
        fail("mcp/catalog.json: servers must be a list")
    entries = []
    seen = set()
    for server in servers:
        if not isinstance(server, dict):
            fail("mcp/catalog.json: server entry is not an object")
        ident = server.get("id")
        if not isinstance(ident, str) or not ident:
            fail("mcp/catalog.json: server without id")
        if ident in seen:
            fail(f"duplicate MCP id: {ident}")
        seen.add(ident)
        entries.append(
            {
                "id": ident,
                "name": server.get("name", ident),
                "description": server.get("description", ""),
                "type": server.get("type", "local"),
                "default": bool(server.get("default", False)),
                "requires": server.get("requires", []),
                "secrets": server.get("secrets", []),
                "telemetry": server.get("telemetry", "none"),
                "note": server.get("note"),
                "source": "mcp/catalog.json",
            }
        )
    return sorted(entries, key=lambda item: item["id"])


def skill_catalog(root: Path) -> list[dict]:
    data = load_json(root / "skills" / "catalog.json")
    skills = data.get("skills")
    if not isinstance(skills, list):
        fail("skills/catalog.json: skills must be a list")
    entries = []
    seen = set()
    for skill in skills:
        if not isinstance(skill, dict):
            fail("skills/catalog.json: entry is not an object")
        ident = skill.get("id")
        if not isinstance(ident, str) or not ident:
            fail("skills/catalog.json: entry without id")
        if ident in seen:
            fail(f"duplicate skill id: {ident}")
        seen.add(ident)
        entries.append(
            {
                "id": ident,
                "name": skill.get("name", ident),
                "description": skill.get("description", ""),
                "default": bool(skill.get("default", False)),
                "kind": skill.get("kind", "skill"),
                "repo": skill.get("repo"),
                "ref": skill.get("ref", "main"),
                "commit": skill.get("commit"),
                "path": skill.get("path"),
                "license": skill.get("license"),
                "autoinvoke": skill.get("autoinvoke"),
                "note": skill.get("note"),
                "plugin": skill.get("plugin"),
                "cli": skill.get("cli"),
                "python_deps": skill.get("python_deps"),
                "source": "skills/catalog.json",
            }
        )
    return sorted(entries, key=lambda item: item["id"])


def build(root: Path) -> dict[str, dict]:
    return {
        "languages": {
            "version": VERSION,
            "languages": language_catalog(root),
        },
        "mcp": {
            "version": VERSION,
            "servers": mcp_catalog(root),
        },
        "skills": {
            "version": VERSION,
            "skills": skill_catalog(root),
        },
    }


def render(data: dict) -> str:
    return json.dumps(data, indent=2, ensure_ascii=False) + "\n"


def check(dest: Path, catalogs: dict[str, dict]) -> int:
    status = 0
    for name, data in catalogs.items():
        path = dest / f"{name}.json"
        expected = render(data)
        if not path.is_file():
            print(f"missing: {path}")
            status = 1
            continue
        actual = path.read_text(encoding="utf-8")
        if actual != expected:
            print(f"drift: {path}")
            status = 1
    if status == 0:
        print(f"catalogs up to date: {dest}")
    return status


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", default=None, help="repository root")
    parser.add_argument("--dest", default=None, help="catalog output directory")
    parser.add_argument("--check", action="store_true", help="fail on drift")
    args = parser.parse_args()

    root = Path(args.root).expanduser() if args.root else Path(__file__).resolve().parent.parent
    if not root.is_dir():
        fail(f"repository root not found: {root}")
    dest = Path(args.dest).expanduser() if args.dest else root / "local-extension" / "open-codev-shop" / "catalog"

    catalogs = build(root)
    if args.check:
        return check(dest, catalogs)

    dest.mkdir(parents=True, exist_ok=True)
    for name, data in catalogs.items():
        path = dest / f"{name}.json"
        path.write_text(render(data), encoding="utf-8")
        print(f"wrote: {path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
