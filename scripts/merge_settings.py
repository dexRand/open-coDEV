#!/usr/bin/env python3
"""Deep merge VS Code settings: base + language packs.

--defaults FILE holds values applied only when the user has not set the key
(e.g. the color theme), so a user's choice survives every re-install.
"""

from __future__ import annotations

import sys

from oc_lib import deep_merge, load_jsonc, write_json

LEGACY_PREFIXES = ("vscode-acp.", "opencode-harness.", "opencode2.")


def main() -> int:
    args = sys.argv[1:]
    defaults = None
    if args[:1] == ["--defaults"] and len(args) >= 2:
        defaults, args = args[1], args[2:]
    if len(args) < 2:
        print("usage: merge_settings.py [--defaults FILE] DEST BASE [PACK...]", file=sys.stderr)
        return 2
    dest, base, *packs = args
    merged = load_jsonc(dest)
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
