#!/usr/bin/env python3
"""Configure Proxmox MCP connection and API token without printing secrets."""

from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
import time

from oc_lib import load_jsonc, write_json

DEFAULT_CONFIG = os.path.expanduser("~/.config/proxmox-mcp-plus/config.json")
REQUIRED = (
    ("host", "proxmox", "host"),
    ("user", "auth", "user"),
    ("token_name", "auth", "token_name"),
    ("token_value", "auth", "token_value"),
)


def fail(message: str) -> None:
    print(f"error: {message}", file=sys.stderr)
    raise SystemExit(2)


def backup(path: str) -> None:
    if os.path.exists(path):
        shutil.copy2(path, f"{path}.bak.{int(time.time())}")


def read_config(path: str) -> dict:
    if not os.path.exists(path):
        return {}
    data = load_jsonc(path, {})
    if not isinstance(data, dict):
        fail(f"invalid config: {path}")
    return data


def status_from(config: dict) -> dict:
    missing = []
    for name, section, key in REQUIRED:
        value = config.get(section, {}).get(key) if isinstance(config.get(section), dict) else None
        if not value:
            missing.append(name)
    proxmox = config.get("proxmox") if isinstance(config.get("proxmox"), dict) else {}
    auth = config.get("auth") if isinstance(config.get("auth"), dict) else {}
    return {
        "configured": not missing,
        "missing": missing,
        "host": str(proxmox.get("host") or ""),
        "port": proxmox.get("port") or 8006,
        "verify_ssl": bool(proxmox.get("verify_ssl", True)),
        "user": str(auth.get("user") or ""),
        "token_name": str(auth.get("token_name") or ""),
    }


def skeleton() -> dict:
    return {
        "proxmox": {
            "host": "",
            "port": 8006,
            "verify_ssl": True,
            "service": "PVE",
        },
        "auth": {"user": "", "token_name": "", "token_value": ""},
        "logging": {"level": "INFO"},
        "security": {"dev_mode": False},
        "mcp": {"host": "127.0.0.1", "port": 8000, "transport": "stdio"},
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", default=DEFAULT_CONFIG)
    parser.add_argument("--status", action="store_true")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()

    config = read_config(args.config)
    if args.status:
        state = status_from(config)
        if args.json:
            print(json.dumps(state))
        else:
            print(
                f"configured: {'yes' if state['configured'] else 'no'}"
                f" (missing: {', '.join(state['missing']) or 'none'})"
            )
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

    updates = {key: str(payload.get(key) or "").strip() for key in ("host", "user", "token_name", "token_value")}
    port_raw = str(payload.get("port") or "").strip()
    for key, value in updates.items():
        if "\n" in value or "\r" in value:
            fail(f"{key}: value cannot contain newlines")
    port = 0
    if port_raw:
        try:
            port = int(port_raw)
        except ValueError:
            fail("port must be a number")
        if not 1 <= port <= 65535:
            fail("port must be between 1 and 65535")

    if not config:
        config = skeleton()
    for section in ("proxmox", "auth", "logging", "security", "mcp"):
        config.setdefault(section, {})
        if not isinstance(config[section], dict):
            config[section] = {}

    changed = []
    if updates["host"]:
        config["proxmox"]["host"] = updates["host"]
        changed.append("host")
    if port:
        config["proxmox"]["port"] = port
        changed.append("port")
    if updates["user"]:
        config["auth"]["user"] = updates["user"]
        changed.append("user")
    if updates["token_name"]:
        config["auth"]["token_name"] = updates["token_name"]
        changed.append("token_name")
    if updates["token_value"]:
        config["auth"]["token_value"] = updates["token_value"]
        changed.append("token_value")
    if "verify_ssl" in payload:
        verify_ssl = bool(payload.get("verify_ssl"))
        config["proxmox"]["verify_ssl"] = verify_ssl
        if not verify_ssl:
            config["security"]["dev_mode"] = True
        changed.append("verify_ssl")

    if not changed:
        print("nothing changed")
        return 0
    os.makedirs(os.path.dirname(os.path.abspath(args.config)), exist_ok=True)
    backup(args.config)
    write_json(args.config, config, indent=2)
    os.chmod(args.config, 0o600)
    state = status_from(config)
    print(f"saved: {', '.join(changed)} -> {args.config} (mode 600)")
    print(f"configured: {'yes' if state['configured'] else 'no'} (missing: {', '.join(state['missing']) or 'none'})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
