#!/usr/bin/env python3
"""Deep merge VS Code settings: base + language packs."""

from __future__ import annotations

import sys

from oc_lib import deep_merge, load_jsonc, write_json

LEGACY_PREFIXES = ("vscode-acp.", "opencode-harness.", "opencode2.")


def main() -> int:
    if len(sys.argv) < 3:
        print("usage: merge_settings.py DEST BASE [PACK...]", file=sys.stderr)
        return 2
    dest, base, *packs = sys.argv[1:]
    merged = load_jsonc(dest)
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
