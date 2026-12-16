#!/usr/bin/env python3
"""Configure search-skills API keys without printing secret values."""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import sys
import time

from oc_lib import load_jsonc

HOME = os.path.expanduser("~")
CREDENTIALS = os.path.join(HOME, ".openclaw", "credentials", "search.json")
MINERU_ENV = os.path.join(
    HOME, ".config", "opencode", "skills", "mineru-extract", ".env"
)
DEFAULT_GROK_URL = "https://api.x.ai/v1"
DEFAULT_GROK_MODEL = "grok-4.1-fast"
ENV_LINE = re.compile(r"^([A-Za-z_][A-Za-z0-9_]*)=(.*)$")


def fail(message: str) -> None:
    print(f"error: {message}", file=sys.stderr)
    raise SystemExit(2)


def backup(path: str) -> None:
    if os.path.exists(path):
        shutil.copy2(path, f"{path}.bak.{int(time.time())}")


def write_private(path: str, text: str) -> None:
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    backup(path)
    tmp = path + ".tmp"
    try:
        with open(tmp, "w", encoding="utf-8") as handle:
            handle.write(text)
        os.chmod(tmp, 0o600)
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)


def read_credentials() -> dict:
    if not os.path.exists(CREDENTIALS):
        return {}
    try:
        data = load_jsonc(CREDENTIALS)
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def read_env() -> dict[str, str]:
    values: dict[str, str] = {}
    if not os.path.exists(MINERU_ENV):
        return values
    with open(MINERU_ENV, encoding="utf-8") as handle:
        for line in handle:
            match = ENV_LINE.match(line.strip())
            if match:
                values[match.group(1)] = match.group(2).strip().strip("\"'")
    return values


def status() -> dict[str, bool]:
    cred = read_credentials()
    grok = cred.get("grok")
    env = read_env()
    return {
        "exa": bool(cred.get("exa")),
        "tavily": bool(cred.get("tavily")),
        "grok": bool(isinstance(grok, dict) and grok.get("apiKey")),
        "mineru": bool(env.get("MINERU_TOKEN")),
    }


def apply(updates: dict[str, str]) -> list[str]:
    for key in ("exa", "tavily", "grok", "mineru"):
        value = updates.get(key, "")
        if "\n" in value or "\r" in value:
            fail(f"{key}: value cannot contain newlines")
    changed = []
    if any(updates.get(key) for key in ("exa", "tavily", "grok")):
        cred = read_credentials()
        if updates.get("exa"):
            cred["exa"] = updates["exa"]
            changed.append("exa")
        if updates.get("tavily"):
            cred["tavily"] = updates["tavily"]
            changed.append("tavily")
        if updates.get("grok"):
            previous = cred.get("grok") if isinstance(cred.get("grok"), dict) else {}
            cred["grok"] = {
                "apiUrl": previous.get("apiUrl") or DEFAULT_GROK_URL,
                "apiKey": updates["grok"],
                "model": previous.get("model") or DEFAULT_GROK_MODEL,
            }
            changed.append("grok")
        write_private(CREDENTIALS, json.dumps(cred, indent=2) + "\n")
    if updates.get("mineru"):
        env = read_env()
        env["MINERU_TOKEN"] = updates["mineru"]
        env.setdefault("MINERU_API_BASE", "https://mineru.net")
        lines = [f"{key}={env[key]}" for key in sorted(env)]
        write_private(MINERU_ENV, "\n".join(lines) + "\n")
        changed.append("mineru")
    return changed


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--status", action="store_true", help="show configured keys")
    parser.add_argument("--json", action="store_true", help="machine-readable output")
    args = parser.parse_args()

    if args.status:
        state = status()
        if args.json:
            print(json.dumps(state))
        else:
            print(" ".join(f"{key}={'set' if value else 'missing'}" for key, value in state.items()))
        return 0

    raw = sys.stdin.read().strip()
    if not raw:
        fail("expected a JSON object on stdin")
    try:
        payload = json.loads(raw)
    except json.JSONDecodeError as error:
        fail(f"invalid JSON: {error}")
    if not isinstance(payload, dict):
        fail("payload must be a JSON object")
    updates = {
        key: str(payload.get(key) or "").strip()
        for key in ("exa", "tavily", "grok", "mineru")
    }
    changed = apply(updates)
    if not changed:
        print("nothing changed")
        return 0
    state = status()
    print("saved: " + ", ".join(changed))
    print("configured: " + ", ".join(key for key, value in state.items() if value))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
