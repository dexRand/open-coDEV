#!/usr/bin/env python3
"""Self-update open-coDEV: fetch/ff-only pull and rerun install.sh."""

from __future__ import annotations

import argparse
import os
import subprocess
import sys


def run(command: list[str], cwd: str, capture: bool = True) -> subprocess.CompletedProcess:
    return subprocess.run(
        command,
        cwd=cwd,
        capture_output=capture,
        text=True,
        check=False,
    )


def git(repo: str, *args: str, capture: bool = True) -> subprocess.CompletedProcess:
    return run(["git", "-C", repo, *args], cwd=repo, capture=capture)


def find_repo(explicit: str | None) -> str:
    candidates: list[str] = []
    if explicit:
        candidates.append(os.path.expanduser(explicit))
    configured = os.environ.get("OPEN_CODEV_REPO", "").strip()
    if configured:
        candidates.append(os.path.expanduser(configured))
    saved = os.path.expanduser("~/.config/opencode/open-codev.repo")
    try:
        with open(saved, encoding="utf-8") as handle:
            candidates.append(handle.read().strip())
    except OSError:
        pass
    candidates.append(os.getcwd())
    candidates.append(os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))
    candidates.append(os.path.expanduser("~/open-coDEV"))
    seen = set()
    for candidate in candidates:
        if not candidate or candidate in seen:
            continue
        seen.add(candidate)
        if not os.path.isdir(candidate):
            continue
        top = git(candidate, "rev-parse", "--show-toplevel")
        if top.returncode != 0:
            continue
        root = top.stdout.strip()
        if os.path.isfile(os.path.join(root, "install.sh")):
            return root
    raise SystemExit("error: open-coDEV repository not found; use --repo PATH")


def read_saved_args(path: str) -> list[str]:
    if not os.path.exists(path):
        return []
    with open(path, encoding="utf-8") as handle:
        return [line.rstrip("\n") for line in handle if line.rstrip("\n")]


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", default=None, help="path to the open-coDEV repository")
    parser.add_argument("--check", action="store_true", help="report update status only")
    parser.add_argument("--dry-run", action="store_true", help="show commands without running")
    parser.add_argument("--force", action="store_true", help="allow a dirty working tree")
    parser.add_argument(
        "--non-interactive",
        action="store_true",
        help="pass --non-interactive to install.sh",
    )
    args, extra = parser.parse_known_args()
    install_args = [item for item in extra if item != "--"]
    if args.non_interactive and "--non-interactive" not in install_args:
        install_args.append("--non-interactive")

    repo = find_repo(args.repo)
    branch = git(repo, "rev-parse", "--abbrev-ref", "HEAD")
    if branch.returncode != 0:
        print(f"error: not a git repository: {repo}", file=sys.stderr)
        return 2
    branch_name = branch.stdout.strip()
    upstream = git(repo, "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}")
    if upstream.returncode != 0:
        print("error: current branch has no upstream; set one with git branch --set-upstream-to", file=sys.stderr)
        return 2
    upstream_name = upstream.stdout.strip()
    dirty = bool(git(repo, "status", "--porcelain").stdout.strip())

    if args.check:
        if dirty:
            print("working tree: dirty")
        else:
            print("working tree: clean")
        fetch = git(repo, "fetch")
        if fetch.returncode != 0:
            print(f"error: git fetch failed: {fetch.stderr.strip()}", file=sys.stderr)
            return 2
        behind = int(git(repo, "rev-list", "--count", "HEAD..@{u}").stdout.strip() or "0")
        ahead = int(git(repo, "rev-list", "--count", "@{u}..HEAD").stdout.strip() or "0")
        print(f"repo: {repo}")
        print(f"branch: {branch_name} -> {upstream_name}")
        print(f"behind: {behind}, ahead: {ahead}")
        if behind:
            print("update available")
            return 1
        print("up to date")
        return 0

    if dirty and not args.force:
        print("error: working tree is dirty; commit/stash changes or use --force", file=sys.stderr)
        return 1

    if args.dry_run:
        print(f"repo: {repo}")
        print(f"branch: {branch_name} -> {upstream_name}")
        if dirty:
            print("working tree: dirty (--force)")
        print(f"would run: git -C {repo} pull --ff-only")
        saved = read_saved_args(os.path.expanduser("~/.config/opencode/install.args"))
        command = ["bash", "install.sh", *(install_args or saved)]
        print("would run: " + " ".join(command))
        return 0

    fetch = git(repo, "fetch")
    if fetch.returncode != 0:
        print(f"error: git fetch failed: {fetch.stderr.strip()}", file=sys.stderr)
        return 2
    pull = git(repo, "pull", "--ff-only")
    if pull.returncode != 0:
        print(f"error: fast-forward pull failed: {pull.stderr.strip() or pull.stdout.strip()}", file=sys.stderr)
        return 1
    print(pull.stdout.strip() or "already up to date")

    if not install_args:
        install_args = read_saved_args(os.path.expanduser("~/.config/opencode/install.args"))
    command = ["bash", os.path.join(repo, "install.sh"), *install_args]
    print("running: " + " ".join(command))
    result = subprocess.run(command, cwd=repo, check=False)
    return result.returncode


if __name__ == "__main__":
    raise SystemExit(main())
