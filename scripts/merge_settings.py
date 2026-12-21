#!/usr/bin/env python3
"""Deep merge VS Code settings: base + language packs.

--defaults FILE holds values applied only when the user has not set the key
(e.g. the color theme), so a user's choice survives every re-install.

--import FILE copies the keys DEST does not have yet from another editor's
settings (inside WSL: the Linux VSCodium's, when moving to VSCodium for
Windows), except window.* keys, which belong to the window of that editor.
"""

from __future__ import annotations

import sys

from oc_lib import deep_merge, load_jsonc, write_json

LEGACY_PREFIXES = ("vscode-acp.", "opencode-harness.", "opencode2.")
NOT_IMPORTED = ("window.",)


def main() -> int:
    args = sys.argv[1:]
    defaults = imported = None
    while args[:1] in (["--defaults"], ["--import"]) and len(args) >= 2:
        if args[0] == "--defaults":
            defaults = args[1]
        else:
            imported = args[1]
        args = args[2:]
    if len(args) < 2:
        print(
            "usage: merge_settings.py [--defaults FILE] [--import FILE] DEST BASE [PACK...]",
            file=sys.stderr,
        )
        return 2
    dest, base, *packs = args
    merged = load_jsonc(dest)
    if imported:
        extra = {
            key: value
            for key, value in load_jsonc(imported).items()
            if key not in merged and not key.startswith(NOT_IMPORTED)
        }
        if extra:
            merged.update(extra)
            print(f"    imported {len(extra)} keys from {imported}")
    if defaults:
        merged = deep_merge(load_jsonc(defaults), merged)
    merged = deep_merge(merged, load_jsonc(base))
    for pack in packs:
        merged = deep_merge(merged, load_jsonc(pack))
    for key in [key for key in merged if key.startswith(LEGACY_PREFIXES)]:
        merged.pop(key, None)
    write_json(dest, merged, indent=4)
    print(f"    {len(merged)} keys in {dest}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
