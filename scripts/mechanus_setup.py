#!/usr/bin/env python3
"""Show or change the model used by each Mechanus agent."""

from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
import time

from oc_lib import load_jsonc, write_json

DEFAULT_CONFIG = os.path.expanduser("~/.config/opencode/opencode.jsonc")
AGENTS = ("MONOLITH-00", "ASU-001", "ARBITER", "RECON")


def fail(message: str) -> None:
    print(f"error: {message}", file=sys.stderr)
    raise SystemExit(2)


def backup(path: str) -> None:
    if os.path.exists(path):
        shutil.copy2(path, f"{path}.bak.{int(time.time())}")


def models_from(config_path: str) -> dict[str, str]:
    config = load_jsonc(config_path, {})
    agents = config.get("agents") if isinstance(config, dict) else None
    if not isinstance(agents, dict):
        return {}
    result = {}
    for name in AGENTS:
        item = agents.get(name)
        if isinstance(item, dict):
            result[name] = str(item.get("model") or "")
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", default=DEFAULT_CONFIG)
    parser.add_argument("--status", action="store_true")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()

    if args.status:
        models = models_from(args.config)
        if args.json:
            print(json.dumps(models))
        else:
            for name, model in models.items():
                print(f"{name}: {model or '(not set)'}")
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
    unknown = [name for name in payload if name not in AGENTS]
    if unknown:
        fail(f"unknown Mechanus agent(s): {', '.join(unknown)}")

    config = load_jsonc(args.config, {})
    if not isinstance(config, dict):
        fail(f"invalid config: {args.config}")
    agents = config.get("agents")
    if not isinstance(agents, dict):
        fail("Mechanus is not installed: no agents in opencode config")

    updated = []
    for name, value in payload.items():
        model = str(value or "").strip()
        if not model or "\n" in model or "\r" in model:
            fail(f"{name}: invalid model")
        if not isinstance(agents.get(name), dict):
            fail(f"{name}: agent is not installed")
        agents[name]["model"] = model
        updated.append(f"{name}={model}")

    if not updated:
        print("nothing changed")
        return 0
    backup(args.config)
    write_json(args.config, config, indent=2)
    print("updated: " + ", ".join(updated))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
