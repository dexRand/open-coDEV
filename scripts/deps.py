#!/usr/bin/env python3
"""Manage status, updates, and audit for open-coDEV MCP dependencies."""

from __future__ import annotations

import argparse
import json
import sys
import urllib.request

import install_deps

OSV_API = "https://api.osv.dev/v1/query"
USER_AGENT = "open-coDEV"


def info(message: str) -> None:
    print(message)


def warn(message: str) -> None:
    print(f"warning: {message}", file=sys.stderr)


def status() -> int:
    lock = install_deps.read_lock()
    info(f"lock: {install_deps.LOCK}")
    node = lock.get("node")
    kubectl = lock.get("kubectl")
    playwright = lock.get("playwright")
    if node:
        info(f"node:       {node.get('version', '?')} ({node.get('source', '?')})")
    else:
        info("node:       not installed")
    if kubectl:
        info(f"kubectl:    {kubectl.get('version', '?')} ({kubectl.get('source', '?')})")
    else:
        info("kubectl:    not installed")
    if playwright:
        info(
            "playwright: "
            f"@playwright/mcp {playwright.get('mcpVersion', '?')} "
            f"({playwright.get('browser', '?')})"
        )
    else:
        info("playwright: not installed")
    return 0


def check(strict: bool = False) -> int:
    lock = install_deps.read_lock()
    outdated = False
    node = lock.get("node")
    kubectl = lock.get("kubectl")
    playwright = lock.get("playwright")
    if not any((node, kubectl, playwright)):
        info("no dependencies installed; use ./install.sh --with-mcp ...")
        return 0

    if node:
        if node.get("source") == "system":
            info("node:       managed by the system, update with the package manager")
        else:
            try:
                versions = install_deps.node_lts_versions()
            except Exception as error:  # noqa: BLE001
                warn(f"Node check failed: {error}")
            else:
                current = node.get("version", "?")
                latest = versions[0]
                blocker = install_deps.missing_library(
                    install_deps.node_problem(install_deps.NODE_ROOT / latest / "bin")
                )
                if blocker:
                    # ensure_node already fell back: compare within that line.
                    info(f"node:       {latest} needs {blocker}, missing here")
                    major = install_deps.node_major(current)
                    latest = next(
                        (v for v in versions if install_deps.node_major(v) == major),
                        latest,
                    )
                if current != latest:
                    outdated = True
                    state = f"update to {latest}"
                else:
                    state = "up to date"
                info(f"node:       {current} → {state}")
    if kubectl:
        if kubectl.get("source") == "system":
            info("kubectl:    managed by the system, update with the package manager")
        else:
            try:
                latest = install_deps.latest_kubectl()
            except Exception as error:  # noqa: BLE001
                warn(f"kubectl check failed: {error}")
            else:
                current = kubectl.get("version", "?")
                if current != latest:
                    outdated = True
                    state = f"update to {latest}"
                else:
                    state = "up to date"
                info(f"kubectl:    {current} → {state}")
    if playwright:
        try:
            latest = install_deps.latest_npm_version("@playwright/mcp")
        except Exception as error:  # noqa: BLE001
            warn(f"Playwright check failed: {error}")
        else:
            current = playwright.get("mcpVersion", "?")
            if current != latest:
                outdated = True
                state = f"update to {latest}"
            else:
                state = "up to date"
            info(f"playwright: {current} → {state}")
    return 1 if strict and outdated else 0


def update(browser: str | None = None) -> int:
    lock = install_deps.read_lock()
    if not any(lock.get(item) for item in ("node", "kubectl", "playwright")):
        info("no dependencies installed; use ./install.sh --with-mcp ...")
        return 0
    node = lock.get("node") or {}
    if node.get("source") == "local":
        install_deps.ensure_node(force=True)
    elif node:
        info("node: managed by the system, skipping (use the package manager)")
    kubectl = lock.get("kubectl") or {}
    if kubectl.get("source") == "local":
        install_deps.ensure_kubectl(force=True)
    elif kubectl:
        info("kubectl: managed by the system, skipping (use the package manager)")
    playwright = lock.get("playwright") or {}
    if playwright:
        selected = browser or playwright.get("browser", "chromium")
        if not install_deps.ensure_playwright_browser(selected, force=True):
            warn("update incomplete")
            return 1
    info("update complete")
    return 0


def osv_query(name: str, version: str) -> list[dict]:
    payload = json.dumps(
        {"package": {"name": name, "ecosystem": "npm"}, "version": version}
    ).encode("utf-8")
    request = urllib.request.Request(
        OSV_API,
        data=payload,
        headers={
            "Content-Type": "application/json",
            "User-Agent": USER_AGENT,
        },
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        data = json.load(response)
    return data.get("vulns", [])


def audit() -> int:
    lock = install_deps.read_lock()
    playwright = lock.get("playwright") or {}
    found = 0
    if playwright:
        packages = {
            "@playwright/mcp": playwright.get("mcpVersion"),
            "playwright": playwright.get("playwrightVersion"),
        }
        for name, version in packages.items():
            if not version or version == "unknown":
                continue
            try:
                vulns = osv_query(name, version)
            except Exception as error:  # noqa: BLE001
                warn(f"OSV {name}@{version}: {error}")
                continue
            if not vulns:
                info(f"{name}@{version}: no known vulnerabilities")
                continue
            found += len(vulns)
            for vuln in vulns:
                info(
                    f"{name}@{version}: {vuln.get('id', '?')} "
                    f"{vuln.get('summary', '')}"
                )
    else:
        info("Playwright not installed: npm audit not applicable")
    if not playwright and not lock.get("node") and not lock.get("kubectl"):
        info("no dependencies installed")
    info("note: Node and kubectl have no OSV npm audit; keep LTS/stable updated with `ocdeps check`.")
    return 1 if found else 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("status")
    check_cmd = sub.add_parser("check")
    check_cmd.add_argument("--strict", action="store_true")
    update_cmd = sub.add_parser("update")
    update_cmd.add_argument(
        "--browser", choices=("chromium", "firefox", "webkit"), default=None
    )
    sub.add_parser("audit")
    args = parser.parse_args()
    if args.command == "status":
        return status()
    if args.command == "check":
        return check(args.strict)
    if args.command == "update":
        return update(args.browser)
    return audit()


if __name__ == "__main__":
    raise SystemExit(main())
