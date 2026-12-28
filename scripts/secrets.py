#!/usr/bin/env python3
"""Manage ~/.config/opencode/secrets.env without printing values."""

from __future__ import annotations

import argparse
import getpass
import os
import re
import shlex
import sys

SECRETS = os.path.expanduser("~/.config/opencode/secrets.env")
NAME_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
LINE_RE = re.compile(r"^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$")
KNOWN = (
    "GITHUB_PERSONAL_ACCESS_TOKEN",
    "CONTEXT7_API_KEY",
    "PROXMOX_MCP_CONFIG",
    "KUBECONFIG",
    "OPENCODE_MCP_FS_DIRS",
    "OPENCODE_DISABLE_MODELS_FETCH",
    "DISABLE_TELEMETRY",
    "JCODEMUNCH_TOKENIZER_DOWNLOAD",
)


def fail(message: str) -> None:
    print(f"error: {message}", file=sys.stderr)
    raise SystemExit(2)


def unquote_env(raw: str) -> str:
    try:
        words = shlex.split(raw)
    except ValueError:
        words = None
    if words is not None:
        if len(words) == 1:
            return words[0]
        if not words:
            return ""
    if len(raw) >= 2 and raw[0] == raw[-1] and raw[0] in "\"'":
        return raw[1:-1]
    return raw


def read_values() -> dict[str, str]:
    values: dict[str, str] = {}
    if not os.path.exists(SECRETS):
        return values
    with open(SECRETS, encoding="utf-8") as handle:
        for line in handle:
            match = LINE_RE.match(line.strip())
            if not match:
                continue
            values[match.group(1)] = unquote_env(match.group(2).strip())
    return values


def write_value(name: str, value: str) -> None:
    if "\n" in value or "\r" in value:
        fail("the secret cannot contain newlines")
    os.makedirs(os.path.dirname(os.path.abspath(SECRETS)), exist_ok=True)
    existing = ""
    if os.path.exists(SECRETS):
        with open(SECRETS, encoding="utf-8") as handle:
            existing = handle.read()
    prefix = re.compile(rf"^(?:export\s+)?{re.escape(name)}\s*=")
    lines = [line for line in existing.splitlines() if not prefix.match(line.strip())]
    lines.append(f"{name}={shlex.quote(value)}")
    tmp = SECRETS + ".tmp"
    try:
        with open(tmp, "w", encoding="utf-8") as handle:
            handle.write("\n".join(lines).rstrip() + "\n")
        os.chmod(tmp, 0o600)
        os.replace(tmp, SECRETS)
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)


def remove_value(name: str) -> bool:
    if not os.path.exists(SECRETS):
        return False
    with open(SECRETS, encoding="utf-8") as handle:
        lines = handle.readlines()
    prefix = re.compile(rf"^(?:export\s+)?{re.escape(name)}\s*=")
    kept = [line for line in lines if not prefix.match(line.strip())]
    if len(kept) == len(lines):
        return False
    tmp = SECRETS + ".tmp"
    try:
        with open(tmp, "w", encoding="utf-8") as handle:
            handle.writelines(kept)
        os.chmod(tmp, 0o600)
        os.replace(tmp, SECRETS)
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)
    return True


def preview(value: str) -> str:
    if not value:
        return "(empty)"
    if len(value) <= 8:
        return "***"
    return f"{value[:4]}…{value[-4:]} (len={len(value)})"


def cmd_list() -> int:
    values = read_values()
    print(f"file: {SECRETS}")
    for name in KNOWN:
        value = values.get(name)
        state = "set " + preview(value) if value else "not set"
        print(f"  {name:<36} {state}")
    extra = sorted(set(values) - set(KNOWN))
    for name in extra:
        print(f"  {name:<36} set " + preview(values[name]))
    return 0


def cmd_check(args) -> int:
    value = read_values().get(args.name)
    if value:
        print(f"{args.name}: set {preview(value)}")
        return 0
    print(f"{args.name}: not set")
    return 1


def cmd_set(args) -> int:
    if not NAME_RE.match(args.name):
        fail(f"invalid variable name: {args.name}")
    if args.stdin:
        value = sys.stdin.read().strip()
        if not value:
            print("nothing changed")
            return 1
        write_value(args.name, value)
        print(f"{args.name}: saved to {SECRETS} (600)")
        return 0
    prompt = f"{args.name}, empty to skip: "
    try:
        value = getpass.getpass(prompt) if args.hide else input(prompt)
    except (EOFError, KeyboardInterrupt):
        return 1
    value = value.strip()
    if not value:
        print("nothing changed")
        return 1
    write_value(args.name, value)
    print(f"{args.name}: saved to {SECRETS} (600, {preview(value)})")
    return 0


def cmd_unset(args) -> int:
    if remove_value(args.name):
        print(f"{args.name}: removed")
        return 0
    print(f"{args.name}: not set")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("list")
    check = sub.add_parser("check")
    check.add_argument("name")
    set_cmd = sub.add_parser("set")
    set_cmd.add_argument("name")
    set_cmd.add_argument("--hide", action="store_true")
    set_cmd.add_argument(
        "--stdin",
        action="store_true",
        help="read the value from stdin (no prompt, no preview)",
    )
    unset = sub.add_parser("unset")
    unset.add_argument("name")
    args = parser.parse_args()
    if args.command == "list":
        return cmd_list()
    if args.command == "check":
        return cmd_check(args)
    if args.command == "set":
        return cmd_set(args)
    return cmd_unset(args)


if __name__ == "__main__":
    raise SystemExit(main())
