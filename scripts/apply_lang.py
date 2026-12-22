#!/usr/bin/env python3
"""Apply or remove one language pack's settings and snippets."""

from __future__ import annotations

import argparse
import json
import shutil
import sys
import time
from pathlib import Path

from oc_lib import deep_merge, load_jsonc, missing_tools, read_languages, write_json

MISSING = object()


def fail(message: str) -> None:
    print(f"error: {message}", file=sys.stderr)
    raise SystemExit(2)


def leaf_items(value, prefix=()):
    if isinstance(value, dict):
        for key in value:
            yield from leaf_items(value[key], prefix + (key,))
    else:
        yield prefix, value


def get_path(data, path):
    current = data
    for key in path:
        if not isinstance(current, dict) or key not in current:
            return MISSING
        current = current[key]
    return current


def delete_path(data, path):
    current = data
    stack = []
    for key in path[:-1]:
        if not isinstance(current, dict) or key not in current:
            return
        stack.append((current, key))
        current = current[key]
    if isinstance(current, dict):
        current.pop(path[-1], None)
    for parent, key in reversed(stack):
        value = parent.get(key)
        if isinstance(value, dict) and not value:
            parent.pop(key, None)


def missing_settings(user: dict, pack: dict) -> list[str]:
    missing = []
    for path, value in leaf_items(pack):
        if get_path(user, path) != value:
            missing.append(".".join(str(item) for item in path))
    return missing


def remove_settings(user: dict, pack: dict, keep: dict) -> list[str]:
    removed = []

    def walk(node: dict, wanted: dict, shared: dict, prefix: tuple) -> None:
        for key in list(wanted):
            path = prefix + (key,)
            if isinstance(shared, dict) and key in shared:
                if isinstance(wanted[key], dict) and isinstance(node.get(key), dict):
                    walk(node[key], wanted[key], shared[key], path)
                    if not node[key]:
                        node.pop(key)
                continue
            if key not in node:
                continue
            if isinstance(wanted[key], dict):
                if isinstance(node[key], dict):
                    walk(node[key], wanted[key], {}, path)
                    if not node[key]:
                        node.pop(key, None)
                continue
            if node[key] == wanted[key]:
                removed.append(".".join(str(item) for item in path))
                node.pop(key, None)

    walk(user, pack, keep, ())
    return removed


def snippet_files(root: Path, manifest: dict) -> list[tuple[Path, Path]]:
    lang_dir = root / "languages" / manifest["id"]
    pairs = []
    for rel in manifest.get("snippets") or []:
        source = lang_dir / rel
        if source.is_file():
            pairs.append((source, source.name))
    return pairs


def backup(path: Path) -> None:
    if path.exists():
        shutil.copy2(path, path.with_name(f"{path.name}.bak.{int(time.time())}"))


def apply(root: Path, manifest: dict, user_dir: Path, dry_run: bool) -> dict:
    settings_path = user_dir / "settings.json"
    pack_path = root / "languages" / manifest["id"] / (manifest.get("settings") or "")
    base = load_jsonc(root / "settings.template.json")
    user = load_jsonc(settings_path)
    pack = load_jsonc(pack_path) if pack_path.is_file() else {}
    merged = deep_merge(user, base)
    merged = deep_merge(merged, pack)
    actions = []
    if dry_run:
        actions.append(f"would merge settings into {settings_path}")
    else:
        user_dir.mkdir(parents=True, exist_ok=True)
        backup(settings_path)
        write_json(str(settings_path), merged, indent=4)
        actions.append(f"merged settings into {settings_path}")

    snippets_dir = user_dir / "snippets"
    for source, name in snippet_files(root, manifest):
        target = snippets_dir / name
        if dry_run:
            actions.append(f"would copy snippet {name}")
            continue
        snippets_dir.mkdir(parents=True, exist_ok=True)
        if target.exists() and target.read_bytes() != source.read_bytes():
            backup(target)
        shutil.copy2(source, target)
        actions.append(f"copied snippet {name}")

    return {
        "language": manifest["id"],
        "settingsPath": str(settings_path),
        "settingsMissing": missing_settings(merged, pack),
        "snippetsMissing": [],
        "actions": actions,
        "skipped": [],
    }


def remove(root: Path, manifest: dict, user_dir: Path, dry_run: bool) -> dict:
    settings_path = user_dir / "settings.json"
    pack_path = root / "languages" / manifest["id"] / (manifest.get("settings") or "")
    base = load_jsonc(root / "settings.template.json")
    user = load_jsonc(settings_path)
    pack = load_jsonc(pack_path) if pack_path.is_file() else {}

    keep = base
    for lang_id, meta in read_languages(str(root / "languages")).items():
        if lang_id == manifest["id"] or not meta.get("settings"):
            continue
        other = root / "languages" / lang_id / meta["settings"]
        if other.is_file():
            keep = deep_merge(keep, load_jsonc(other))

    removed = remove_settings(user, pack, keep)
    actions = []
    if removed:
        if dry_run:
            actions.extend(f"would remove setting {key}" for key in removed)
        else:
            backup(settings_path)
            write_json(str(settings_path), user, indent=4)
            actions.extend(f"removed setting {key}" for key in removed)

    snippets_dir = user_dir / "snippets"
    skipped = []
    for source, name in snippet_files(root, manifest):
        target = snippets_dir / name
        if not target.exists():
            continue
        if target.read_bytes() != source.read_bytes():
            skipped.append(f"kept modified snippet {name}")
            continue
        if dry_run:
            actions.append(f"would remove snippet {name}")
        else:
            target.unlink()
            actions.append(f"removed snippet {name}")

    return {
        "language": manifest["id"],
        "settingsPath": str(settings_path),
        "settingsMissing": missing_settings(user, pack),
        "snippetsMissing": [],
        "actions": actions,
        "skipped": skipped,
    }


def check(root: Path, manifest: dict, user_dir: Path) -> dict:
    settings_path = user_dir / "settings.json"
    pack_path = root / "languages" / manifest["id"] / (manifest.get("settings") or "")
    user = load_jsonc(settings_path)
    pack = load_jsonc(pack_path) if pack_path.is_file() else {}
    snippets_missing = []
    for source, name in snippet_files(root, manifest):
        target = user_dir / "snippets" / name
        if not target.is_file() or target.read_bytes() != source.read_bytes():
            snippets_missing.append(name)
    return {
        "language": manifest["id"],
        "settingsPath": str(settings_path),
        "settingsMissing": missing_settings(user, pack),
        "snippetsMissing": snippets_missing,
        "actions": [],
        "skipped": [],
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", default=None, help="repository root")
    parser.add_argument("--lang", required=True, help="language id")
    parser.add_argument("--user-dir", required=True, help="editor User directory")
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--remove", action="store_true", help="remove the pack")
    group.add_argument("--check", action="store_true", help="report status only")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()

    root = Path(args.root).expanduser() if args.root else Path(__file__).resolve().parent.parent
    user_dir = Path(args.user_dir).expanduser()
    languages = read_languages(str(root / "languages"))
    if args.lang not in languages:
        fail(f"unknown language: {args.lang}")
    manifest = languages[args.lang]

    if args.check:
        result = check(root, manifest, user_dir)
    elif args.remove:
        result = remove(root, manifest, user_dir, args.dry_run)
    else:
        result = apply(root, manifest, user_dir, args.dry_run)

    tools = missing_tools(manifest)
    result["toolsMissing"] = tools["tools"]
    result["toolsHint"] = tools["hint"]

    if args.json:
        print(json.dumps(result, ensure_ascii=False))
        return 0

    print(f"language: {result['language']}")
    print(f"settings: {result['settingsPath']}")
    for action in result["actions"]:
        print(f"  {action}")
    for key in result["settingsMissing"]:
        print(f"  missing setting: {key}")
    for name in result["snippetsMissing"]:
        print(f"  missing snippet: {name}")
    for line in result["skipped"]:
        print(f"  {line}")
    if tools["tools"] and not args.remove:
        print(f"  missing tools: {', '.join(tools['tools'])}")
        print(f"  install them with: {tools['hint']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
