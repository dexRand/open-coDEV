#!/usr/bin/env python3
"""Query the language packs in languages/<id>/language.json."""

from __future__ import annotations

import argparse
import json
import os
import sys
from typing import NoReturn

from oc_lib import missing_tools, read_languages, resolve_selection


def fail(message: str) -> NoReturn:
    print(f"error: {message}", file=sys.stderr)
    raise SystemExit(2)


def selected_languages(args) -> dict:
    languages = read_languages()
    available = list(languages)
    defaults = [item for item in available if languages[item].get("default")]
    chosen, unknown = resolve_selection(
        defaults,
        available,
        getattr(args, "with_lang", ""),
        getattr(args, "without_lang", ""),
        getattr(args, "only_lang", ""),
    )
    if unknown:
        fail(f"unknown languages: {', '.join(unknown)} (available: {', '.join(available)})")
    return {item: languages[item] for item in chosen}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)

    list_cmd = sub.add_parser("list")
    list_cmd.add_argument("--json", action="store_true")

    for name in ("resolve", "extensions", "settings", "snippets", "templates", "missing"):
        cmd = sub.add_parser(name)
        cmd.add_argument("--with-lang", default="")
        cmd.add_argument("--without-lang", default="")
        cmd.add_argument("--only-lang", default="")

    prereq = sub.add_parser("prereqs")
    prereq.add_argument("--with-lang", default="")
    prereq.add_argument("--without-lang", default="")
    prereq.add_argument("--only-lang", default="")

    args = parser.parse_args()

    if args.command == "list":
        languages = read_languages()
        if args.json:
            print(json.dumps(languages, indent=2, ensure_ascii=False))
            return 0
        for lang_id, meta in languages.items():
            mark = "*" if meta.get("default") else " "
            prereqs = ", ".join(meta.get("prerequisites") or []) or "-"
            print(
                f"{mark} {lang_id:<8} {meta.get('name', lang_id):<14} "
                f"prerequisites: {prereqs}"
            )
            for ext in meta.get("extensions") or []:
                print(f"    - {ext}")
        print("\n* = installed by default")
        return 0

    languages = selected_languages(args)

    if args.command == "resolve":
        print(" ".join(languages))
    elif args.command == "extensions":
        for meta in languages.values():
            for ext in meta.get("extensions") or []:
                print(ext)
    elif args.command == "settings":
        for lang_id, meta in languages.items():
            rel = meta.get("settings")
            if not rel:
                continue
            path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "languages", lang_id, rel)
            path = os.path.normpath(path)
            if os.path.isfile(path):
                print(path)
    elif args.command == "snippets":
        for lang_id, meta in languages.items():
            for rel in meta.get("snippets") or []:
                path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "languages", lang_id, rel)
                path = os.path.normpath(path)
                if os.path.isfile(path):
                    print(f"{path}\t{os.path.basename(path)}")
    elif args.command == "templates":
        for lang_id, meta in languages.items():
            rel = meta.get("template")
            if not rel:
                continue
            path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "languages", lang_id, rel)
            path = os.path.normpath(path)
            if os.path.isdir(path):
                print(f"{lang_id}\t{path}")
    elif args.command == "missing":
        # id, tools, hint, packages, command: the last two can be empty.
        for lang_id, meta in languages.items():
            info = missing_tools(meta)
            if info["tools"]:
                fields = (" ".join(info["tools"]), info["hint"], " ".join(info["packages"]), info["command"])
                print("\t".join((lang_id, *fields)))
    elif args.command == "prereqs":
        for lang_id, meta in languages.items():
            for prereq_name in meta.get("prerequisites") or []:
                print(f"{lang_id}\t{prereq_name}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
