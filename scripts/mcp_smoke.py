#!/usr/bin/env python3
"""Run harmless tool-level smoke tests against configured MCP servers."""

from __future__ import annotations

import argparse
import json
import os
import queue
import re
import shlex
import shutil
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.request

import install_deps
from oc_lib import load_jsonc

DEFAULT_CONFIG = os.path.expanduser("~/.config/opencode/opencode.jsonc")
DEFAULT_MANIFEST = os.path.expanduser("~/.config/opencode/mcp-managed.json")
DEFAULT_SECRETS = os.path.expanduser("~/.config/opencode/secrets.env")

NETWORK_SERVERS = {"github", "context7", "proxmox"}
SMOKE: dict[str, list[tuple[str, dict]]] = {
    "filesystem": [("list_allowed_directories", {})],
    "github": [("get_me", {})],
    "context7": [("resolve-library-id", {"libraryName": "python", "query": "python"})],
    "jcodemunch": [("route", {"task": "smoke test"})],
    "proxmox": [("get_nodes", {})],
    "browser": [
        (
            "browser_navigate",
            {"url": "data:text/html,<title>open-coDEV smoke</title><h1>ok</h1>"},
        ),
        ("browser_snapshot", {}),
        ("browser_close", {}),
    ],
}
TOKEN_RE = re.compile(r"(ghp_[A-Za-z0-9]+|github_pat_[A-Za-z0-9_]+|Bearer\s+\S+)")


def sanitize(value: object, limit: int = 220, redact: tuple[str, ...] = ()) -> str:
    text = str(value)
    variants = set()
    for secret in redact:
        if secret:
            variants.add(secret)
            escaped = json.dumps(secret)[1:-1]
            if escaped != secret:
                variants.add(escaped)
    for secret in sorted(variants, key=len, reverse=True):
        text = text.replace(secret, "***")
    text = TOKEN_RE.sub("***", text)
    text = " ".join(text.split())
    return text[:limit]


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


def read_env_file(path: str) -> dict[str, str]:
    values: dict[str, str] = {}
    if not os.path.exists(path):
        return values
    pattern = re.compile(r"^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$")
    with open(path, encoding="utf-8") as handle:
        for line in handle:
            match = pattern.match(line.strip())
            if not match:
                continue
            values[match.group(1)] = unquote_env(match.group(2).strip())
    return values


ENV_RE = re.compile(r"\$?\{env:([A-Za-z_][A-Za-z0-9_]*)\}")
SECRET_WORD_RE = re.compile(
    r"(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PASSPHRASE|PWD|CREDENTIAL|PAT|AUTH)S?\d*$"
)


def resolve_env(value: str, secrets: dict[str, str]) -> str:
    return ENV_RE.sub(
        lambda match: secrets.get(match.group(1), os.environ.get(match.group(1), "")),
        value,
    )


def is_secret_name(name: str) -> bool:
    return any(SECRET_WORD_RE.search(part) for part in name.upper().split("_"))


def known_secrets(server: dict, secrets: dict[str, str]) -> tuple[str, ...]:
    values = {
        value for name, value in secrets.items() if is_secret_name(name) and len(value) >= 6
    }
    for section in ("headers", "environment"):
        entries = server.get(section)
        if not isinstance(entries, dict):
            continue
        for raw in entries.values():
            for name in ENV_RE.findall(str(raw)):
                if not is_secret_name(name):
                    continue
                value = os.environ.get(name, "")
                if len(value) >= 6:
                    values.add(value)
    return tuple(sorted(values, key=len, reverse=True))


class StdioClient:
    def __init__(
        self,
        command: list[str],
        *,
        cwd: str | None,
        env: dict[str, str],
        timeout: float,
        redact: tuple[str, ...] = (),
    ):
        self.timeout = timeout
        self.redact = redact
        self.process = subprocess.Popen(
            command,
            cwd=cwd,
            env=env,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            bufsize=1,
        )
        self.next_id = 1
        self.lines: queue.Queue[str] = queue.Queue()
        self.errors: list[str] = []
        threading.Thread(target=self._read_stdout, daemon=True).start()
        threading.Thread(target=self._read_stderr, daemon=True).start()

    def _read_stdout(self) -> None:
        assert self.process.stdout is not None
        for line in self.process.stdout:
            self.lines.put(line)

    def _read_stderr(self) -> None:
        assert self.process.stderr is not None
        for line in self.process.stderr:
            self.errors.append(line.strip())
            if len(self.errors) > 20:
                self.errors.pop(0)

    def _stderr_text(self) -> str:
        return sanitize(" | ".join(self.errors[-3:]), redact=self.redact)

    def _send(self, payload: dict) -> None:
        assert self.process.stdin is not None
        self.process.stdin.write(json.dumps(payload) + "\n")
        self.process.stdin.flush()

    def request(self, method: str, params: dict | None = None) -> dict:
        request_id = self.next_id
        self.next_id += 1
        self._send({"jsonrpc": "2.0", "id": request_id, "method": method, "params": params or {}})
        deadline = time.time() + self.timeout
        while time.time() < deadline:
            remaining = max(0.05, deadline - time.time())
            try:
                line = self.lines.get(timeout=remaining)
            except queue.Empty:
                if self.process.poll() is not None:
                    raise RuntimeError(
                        f"process exited ({self.process.returncode}): {self._stderr_text()}"
                    ) from None
                continue
            line = line.strip()
            if not line:
                continue
            try:
                message = json.loads(line)
            except json.JSONDecodeError:
                continue
            if message.get("id") != request_id:
                continue
            if "error" in message:
                error = message["error"]
                text = error.get("message", error) if isinstance(error, dict) else error
                raise RuntimeError(sanitize(text, redact=self.redact))
            return message.get("result") or {}
        raise RuntimeError(f"timed out after {self.timeout:g}s")

    def notify(self, method: str, params: dict | None = None) -> None:
        self._send({"jsonrpc": "2.0", "method": method, "params": params or {}})

    def initialize(self) -> None:
        self.request(
            "initialize",
            {
                "protocolVersion": "2024-11-05",
                "capabilities": {},
                "clientInfo": {"name": "open-codev-smoke", "version": "1.0"},
            },
        )
        self.notify("notifications/initialized")

    def call_tool(self, name: str, arguments: dict) -> dict:
        result = self.request("tools/call", {"name": name, "arguments": arguments})
        if result.get("isError"):
            raise RuntimeError(tool_error(result, name, self.redact))
        return result

    def close(self) -> None:
        if self.process.poll() is not None:
            return
        self.process.terminate()
        try:
            self.process.wait(timeout=3)
        except subprocess.TimeoutExpired:
            self.process.kill()
            self.process.wait(timeout=3)


def tool_error(result: dict, name: str, redact: tuple[str, ...] = ()) -> str:
    content = result.get("content") or []
    parts = []
    if isinstance(content, list):
        for item in content:
            if isinstance(item, dict) and item.get("text"):
                parts.append(str(item["text"]))
    return sanitize(" ".join(parts) or f"{name} returned isError", redact=redact)


class HttpClient:
    def __init__(
        self, url: str, headers: dict[str, str], timeout: float, redact: tuple[str, ...] = ()
    ):
        self.url = url
        self.headers = headers
        self.timeout = timeout
        self.redact = redact
        self.session = ""
        self.next_id = 1

    def _parse(self, body: str, content_type: str, request_id: int | None = None) -> dict:
        if "text/event-stream" in content_type:
            messages = []
            for line in body.splitlines():
                if line.startswith("data:"):
                    try:
                        messages.append(json.loads(line[5:].strip()))
                    except json.JSONDecodeError:
                        pass
            for message in reversed(messages):
                if request_id is None or message.get("id") == request_id:
                    return message
            return {}
        try:
            return json.loads(body) if body.strip() else {}
        except json.JSONDecodeError:
            return {}

    def post(self, payload: dict, expect_response: bool = True) -> dict:
        headers = {
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
            **self.headers,
        }
        if self.session:
            headers["Mcp-Session-Id"] = self.session
        request = urllib.request.Request(
            self.url,
            data=json.dumps(payload).encode("utf-8"),
            headers=headers,
            method="POST",
        )
        try:
            with urllib.request.urlopen(request, timeout=self.timeout) as response:
                session = response.headers.get("Mcp-Session-Id")
                if session:
                    self.session = session
                body = response.read().decode("utf-8", errors="replace")
                content_type = response.headers.get("Content-Type", "")
        except urllib.error.HTTPError as error:
            body = error.read().decode("utf-8", errors="replace")
            raise RuntimeError(
                f"HTTP {error.code}: {sanitize(body, redact=self.redact)}"
            ) from None
        except (urllib.error.URLError, TimeoutError) as error:
            raise RuntimeError(sanitize(error, redact=self.redact)) from None
        if not expect_response:
            return {}
        message = self._parse(body, content_type, payload.get("id"))
        if "error" in message:
            error = message["error"]
            text = error.get("message", error) if isinstance(error, dict) else error
            raise RuntimeError(sanitize(text, redact=self.redact))
        return message.get("result") or {}

    def request(self, method: str, params: dict | None = None) -> dict:
        request_id = self.next_id
        self.next_id += 1
        return self.post(
            {"jsonrpc": "2.0", "id": request_id, "method": method, "params": params or {}}
        )

    def notify(self, method: str, params: dict | None = None) -> None:
        self.post({"jsonrpc": "2.0", "method": method, "params": params or {}}, expect_response=False)

    def initialize(self) -> None:
        self.request(
            "initialize",
            {
                "protocolVersion": "2024-11-05",
                "capabilities": {},
                "clientInfo": {"name": "open-codev-smoke", "version": "1.0"},
            },
        )
        self.notify("notifications/initialized")

    def call_tool(self, name: str, arguments: dict) -> dict:
        result = self.request("tools/call", {"name": name, "arguments": arguments})
        if result.get("isError"):
            raise RuntimeError(tool_error(result, name, self.redact))
        return result

    def close(self) -> None:
        pass


def build_client(
    server: dict,
    secrets: dict[str, str],
    timeout: float,
    redact: tuple[str, ...] = (),
):
    if server.get("type") == "remote":
        headers = {
            key: resolve_env(str(value), secrets)
            for key, value in (server.get("headers") or {}).items()
        }
        return HttpClient(str(server.get("url") or ""), headers, timeout, redact)
    command = server.get("command")
    if not isinstance(command, list) or not command:
        raise RuntimeError("missing local command")
    env = os.environ.copy()
    env.update(secrets)
    for key, value in (server.get("environment") or {}).items():
        env[str(key)] = resolve_env(str(value), secrets)
    return StdioClient(
        [str(part) for part in command],
        cwd=server.get("cwd"),
        env=env,
        timeout=timeout,
        redact=redact,
    )


def run_server(server_id: str, server: dict, secrets: dict[str, str], timeout: float) -> dict:
    steps = SMOKE.get(server_id)
    if not steps:
        return {"server": server_id, "status": "skipped", "detail": "no smoke test defined"}
    client = None
    redact = known_secrets(server, secrets)
    temp_cwd = ""
    if server_id == "browser" and not server.get("cwd"):
        temp_cwd = tempfile.mkdtemp(prefix="open-codev-browser-smoke-")
        server = {**server, "cwd": temp_cwd}
    try:
        client = build_client(server, secrets, timeout, redact)
        client.initialize()
        for tool, arguments in steps:
            client.call_tool(tool, arguments)
        return {
            "server": server_id,
            "status": "ok",
            "tool": ", ".join(tool for tool, _ in steps),
            "detail": "",
        }
    except Exception as error:  # noqa: BLE001 - report the tool/server failure
        return {
            "server": server_id,
            "status": "failed",
            "tool": ", ".join(tool for tool, _ in steps),
            "detail": sanitize(error, redact=redact),
        }
    finally:
        if client is not None:
            client.close()
        if temp_cwd:
            shutil.rmtree(temp_cwd, ignore_errors=True)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", default=DEFAULT_CONFIG)
    parser.add_argument("--manifest", default=DEFAULT_MANIFEST)
    parser.add_argument("--secrets", default=DEFAULT_SECRETS)
    parser.add_argument("--only", default="", help="comma-separated server ids")
    parser.add_argument("--timeout", type=float, default=30.0)
    parser.add_argument("--no-network", action="store_true")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()

    config = load_jsonc(args.config, {})
    servers = ((config.get("mcp") or {}).get("servers") or {}) if isinstance(config, dict) else {}
    manifest = load_jsonc(args.manifest, {"managed": {}})
    managed = (manifest.get("managed") or {}) if isinstance(manifest, dict) else {}
    secrets = read_env_file(args.secrets)
    only = [item for item in re.split(r"[,\s]+", args.only) if item]

    names = only or [name for name in SMOKE if name in servers]
    results = []
    for name in names:
        server = servers.get(name)
        if not isinstance(server, dict):
            results.append({"server": name, "status": "skipped", "detail": "not configured"})
            continue
        info = managed.get(name) or {}
        missing = info.get("missing") or []
        if server.get("disabled") or info.get("disabled"):
            reason = ", ".join(str(item) for item in missing) or "disabled in config"
            results.append({"server": name, "status": "skipped", "detail": f"disabled: {reason}"})
            continue
        if args.no_network and name in NETWORK_SERVERS:
            results.append({"server": name, "status": "skipped", "detail": "--no-network"})
            continue
        if name == "browser":
            browser = str(
                (server.get("environment") or {}).get("OPENCODE_MCP_BROWSER", "chromium")
            )
            if not install_deps.playwright_browser_available(browser):
                results.append(
                    {
                        "server": name,
                        "status": "skipped",
                        "detail": f"Playwright {browser} not installed",
                    }
                )
                continue
        results.append(run_server(name, server, secrets, args.timeout))

    summary = {
        "ok": sum(1 for item in results if item["status"] == "ok"),
        "failed": sum(1 for item in results if item["status"] == "failed"),
        "skipped": sum(1 for item in results if item["status"] == "skipped"),
    }
    if args.json:
        print(json.dumps({"results": results, "summary": summary}, ensure_ascii=False))
    else:
        for item in results:
            marker = {"ok": "[ ok ]", "failed": "[fail]", "skipped": "[skip]"}[item["status"]]
            detail = item.get("detail") or item.get("tool") or ""
            print(f"{marker} {item['server']:<12} {detail}")
        print(
            f"result: {summary['ok']} ok, {summary['failed']} failed, "
            f"{summary['skipped']} skipped"
        )
    return 1 if summary["failed"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
