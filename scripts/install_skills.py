#!/usr/bin/env python3
"""Install the pinned OpenCode skills listed in skills/catalog.json.

Security rules:
- copy files only, never symlinks;
- exclude scripts/, bin/, hooks/, .git/, node_modules/;
- strip the executable bit from everything copied;
- do not install plugins/hooks and never auto-activate anything.
"""

from __future__ import annotations

import argparse
import datetime as dt
import os
import re
import shutil
import subprocess
import sys
import tempfile

from oc_lib import load_jsonc, resolve_selection, write_json

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
CATALOG = os.path.join(ROOT, "skills", "catalog.json")

SKIP_DIRS = {"scripts", "bin", "hooks", ".git", "node_modules", "__pycache__", ".venv"}
MAX_FILE_SIZE = 10 * 1024 * 1024
AUDIT_RE = re.compile(
    r"posthog|sentry\.io|google-analytics|googletagmanager|segment\.io|mixpanel|amplitude",
    re.IGNORECASE,
)


def all_catalog_entries() -> list[dict]:
    return list(load_jsonc(CATALOG).get("skills", []))


def load_catalog() -> dict:
    entries = [
        item
        for item in all_catalog_entries()
        if item.get("kind") in ("skill", "pack")
    ]
    return {item["id"]: item for item in entries}


def defaults(catalog: dict) -> list[str]:
    return [item for item, meta in catalog.items() if meta.get("default")]


def run(cmd: list[str], cwd: str | None = None) -> subprocess.CompletedProcess:
    return subprocess.run(
        cmd,
        cwd=cwd,
        capture_output=True,
        text=True,
        check=False,
    )


def clone_skill_source(entry: dict, dest: str) -> str:
    url = f"https://github.com/{entry['repo']}.git"
    clone = run(
        [
            "git",
            "clone",
            "--depth",
            "1",
            "--filter=blob:none",
            "--sparse",
            "--branch",
            entry.get("ref", "main"),
            url,
            dest,
        ]
    )
    if clone.returncode != 0:
        raise RuntimeError(clone.stderr.strip() or "git clone fallito")

    path = entry.get("path", "")
    if path:
        sparse = run(["git", "-C", dest, "sparse-checkout", "set", path])
        if sparse.returncode != 0:
            raise RuntimeError(sparse.stderr.strip() or "sparse-checkout fallito")

    commit = (entry.get("commit") or "").strip()
    head = run(["git", "-C", dest, "rev-parse", "HEAD"]).stdout.strip()
    if commit and head != commit:
        fetch = run(["git", "-C", dest, "fetch", "--depth", "1", "origin", commit])
        if fetch.returncode != 0:
            print(
                f"    ! {entry['id']}: commit {commit[:12]} not reachable, using {head[:12]}",
                file=sys.stderr,
            )
        else:
            checkout = run(["git", "-C", dest, "checkout", "--detach", commit])
            if checkout.returncode != 0:
                raise RuntimeError(checkout.stderr.strip() or "checkout fallito")
            head = commit
    return head


def skill_directories(entry: dict, source: str) -> list[tuple[str, str]]:
    """Return [(name, source_path)] for a single skill or pack."""
    if entry.get("kind") == "pack":
        result = []
        for item in sorted(os.listdir(source)):
            path = os.path.join(source, item)
            if os.path.isdir(path) and os.path.isfile(os.path.join(path, "SKILL.md")):
                result.append((item, path))
        return result
    if os.path.isfile(os.path.join(source, "SKILL.md")):
        return [(os.path.basename(source.rstrip("/")), source)]
    return []


def copy_skill(source: str, dest: str) -> int:
    staging = f"{dest}.tmp.{os.getpid()}"
    shutil.rmtree(staging, ignore_errors=True)
    os.makedirs(staging, exist_ok=True)
    copied = 0
    try:
        for root, dirs, files in os.walk(source):
            dirs[:] = [
                name
                for name in dirs
                if name not in SKIP_DIRS and not name.startswith(".git")
            ]
            rel = os.path.relpath(root, source)
            target = staging if rel == "." else os.path.join(staging, rel)
            os.makedirs(target, exist_ok=True)
            for name in files:
                src = os.path.join(root, name)
                if os.path.islink(src):
                    continue
                try:
                    if os.path.getsize(src) > MAX_FILE_SIZE:
                        print(f"      ! skipping large file: {src}", file=sys.stderr)
                        continue
                except OSError:
                    continue
                dst = os.path.join(target, name)
                shutil.copy2(src, dst)
                mode = os.stat(dst).st_mode
                os.chmod(dst, mode & ~0o111)
                copied += 1
        if not os.path.isfile(os.path.join(staging, "SKILL.md")):
            raise RuntimeError("missing SKILL.md")
        shutil.rmtree(dest, ignore_errors=True)
        os.replace(staging, dest)
    except Exception:
        shutil.rmtree(staging, ignore_errors=True)
        raise
    return copied


def disable_autoinvoke(dest: str) -> None:
    """Add metadata.opencode/autoinvoke: false without touching the rest."""
    skill = os.path.join(dest, "SKILL.md")
    with open(skill, encoding="utf-8") as handle:
        text = handle.read()
    if "opencode/autoinvoke" in text:
        return
    metadata = "metadata:\n  opencode/autoinvoke: false"
    if text.startswith("---\n"):
        end = text.find("\n---", 4)
        if end != -1:
            text = text[: end + 1] + metadata + "\n" + text[end + 1 :]
        else:
            text = "---\n" + metadata + "\n---\n\n" + text
    else:
        text = "---\n" + metadata + "\n---\n\n" + text
    with open(skill, "w", encoding="utf-8") as handle:
        handle.write(text)


def audit_skill(path: str, name: str) -> None:
    for root, dirs, files in os.walk(path):
        dirs[:] = [item for item in dirs if item not in {".git", "node_modules"}]
        for filename in files:
            full = os.path.join(root, filename)
            try:
                if os.path.getsize(full) > 512 * 1024:
                    continue
                with open(full, encoding="utf-8", errors="ignore") as handle:
                    text = handle.read()
            except OSError:
                continue
            match = AUDIT_RE.search(text)
            if match:
                print(
                    f"    ! audit {name}: possibile endpoint '{match.group(0)}' in "
                    f"{os.path.relpath(full, path)}",
                    file=sys.stderr,
                )


def install(entry: dict, dest_root: str, dry_run: bool, audit: bool) -> list[dict]:
    if dry_run:
        print(f"    ~ {entry['id']} <- {entry['repo']}:{entry.get('path','')}")
        return []
    temp = tempfile.mkdtemp(prefix="open-codev-skills-")
    try:
        source = temp
        commit = clone_skill_source(entry, source)
        skills = skill_directories(entry, os.path.join(source, entry.get("path", "")))
        if not skills:
            raise RuntimeError("no skills found")
        installed = []
        for name, path in skills:
            dest = os.path.join(dest_root, name)
            count = copy_skill(path, dest)
            if entry.get("autoinvoke") is False:
                disable_autoinvoke(dest)
            if audit:
                audit_skill(dest, name)
            print(f"    + {name} ({count} files, {commit[:8]})")
            installed.append(
                {
                    "id": name,
                    "pack": entry["id"],
                    "repo": entry["repo"],
                    "commit": commit,
                    "path": os.path.relpath(path, source),
                    "license": entry.get("license", "UNKNOWN"),
                    "files": count,
                }
            )
        return installed
    finally:
        shutil.rmtree(temp, ignore_errors=True)


def cmd_remove(args) -> int:
    catalog = load_catalog()
    chosen = [item for item in re.split(r"[,;\s]+", args.ids) if item]
    if not chosen:
        print("error: --ids is required", file=sys.stderr)
        return 2
    unknown = [item for item in chosen if item not in catalog]
    if unknown:
        print(f"error: unknown skills: {', '.join(unknown)}", file=sys.stderr)
        return 2
    if not os.path.exists(args.lock):
        print(f"    no lock: {args.lock}")
        return 0
    try:
        lock = load_jsonc(args.lock)
    except (OSError, ValueError) as error:
        print(f"error: lock not readable: {error}", file=sys.stderr)
        return 1
    skills = lock.get("skills") if isinstance(lock, dict) else None
    if not isinstance(skills, dict):
        print("error: lock has no skills map", file=sys.stderr)
        return 1

    removed = []
    for entry_id in chosen:
        for name, meta in list(skills.items()):
            if not isinstance(meta, dict) or meta.get("pack") != entry_id:
                continue
            if not name or os.path.basename(name) != name or name in (".", ".."):
                continue
            path = os.path.join(args.dest, name)
            if os.path.isdir(path) and not os.path.islink(path):
                if args.dry_run:
                    print(f"    ~ would remove {name}")
                else:
                    shutil.rmtree(path)
                    print(f"    - {name}")
            if not args.dry_run:
                skills.pop(name, None)
            removed.append(name)
    if args.dry_run:
        print(f"    ~ would remove {len(removed)} skill(s) for {', '.join(chosen)}")
        return 0
    if removed:
        if os.path.exists(args.lock):
            shutil.copy2(args.lock, f"{args.lock}.bak.{int(dt.datetime.now().timestamp())}")
        write_json(args.lock, lock, indent=2)
        print(f"    lock: {args.lock} ({len(skills)} skills)")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("list")

    resolve = sub.add_parser("resolve")
    resolve.add_argument("--with-skill", default="")
    resolve.add_argument("--without-skill", default="")
    resolve.add_argument("--only-skill", default="")

    install_cmd = sub.add_parser("install")
    install_cmd.add_argument("--ids", default="")
    install_cmd.add_argument("--dest", required=True)
    install_cmd.add_argument("--lock", required=True)
    install_cmd.add_argument("--dry-run", action="store_true")
    install_cmd.add_argument("--strict", action="store_true")
    install_cmd.add_argument("--no-audit", action="store_true")

    remove_cmd = sub.add_parser("remove")
    remove_cmd.add_argument("--ids", required=True)
    remove_cmd.add_argument("--dest", required=True)
    remove_cmd.add_argument("--lock", required=True)
    remove_cmd.add_argument("--dry-run", action="store_true")

    args = parser.parse_args()
    catalog = load_catalog()
    ids = list(catalog)

    if args.command == "list":
        for meta in all_catalog_entries():
            mark = "*" if meta.get("default") else " "
            commit = (meta.get("commit") or "-")[:8]
            suffix = (
                "  [opt-in esterno]"
                if meta.get("kind") not in ("skill", "pack")
                else ""
            )
            print(
                f"{mark} {meta['id']:<14} {meta.get('license','?'):<11} {commit}  "
                f"{meta.get('description','')}{suffix}"
            )
        print("\n* = installed by default")
        return 0

    if args.command == "resolve":
        chosen, unknown = resolve_selection(
            defaults(catalog),
            ids,
            args.with_skill,
            args.without_skill,
            args.only_skill,
        )
        if unknown:
            external = {
                item["id"]: item
                for item in all_catalog_entries()
                if item.get("kind") not in ("skill", "pack")
            }
            for item in unknown:
                if item in external:
                    note = external[item].get("note", "richiede un installer esterno")
                    print(f"error: {item} is external opt-in: {note}", file=sys.stderr)
                else:
                    print(f"error: unknown skill: {item}", file=sys.stderr)
            return 2
        print(" ".join(chosen))
        return 0

    if args.command == "remove":
        return cmd_remove(args)

    chosen = [item for item in re.split(r"[,\s]+", args.ids) if item] or defaults(catalog)
    unknown = [item for item in chosen if item not in catalog]
    if unknown:
        print(f"error: unknown skills: {', '.join(unknown)}", file=sys.stderr)
        return 2

    if not args.dry_run:
        os.makedirs(args.dest, exist_ok=True)

    lock = {"generatedAt": dt.datetime.now(dt.timezone.utc).isoformat(), "skills": {}}  # noqa: UP017
    if os.path.exists(args.lock):
        try:
            old = load_jsonc(args.lock)
            if isinstance(old, dict) and isinstance(old.get("skills"), dict):
                lock["skills"].update(old["skills"])
        except (OSError, ValueError) as error:
            print(f"    ! previous lock not readable: {error}", file=sys.stderr)

    failed = []
    for skill_id in chosen:
        entry = catalog[skill_id]
        print(f"  - {entry['name']} ({entry['repo']})")
        try:
            installed = install(entry, args.dest, args.dry_run, not args.no_audit)
            for item in installed:
                lock["skills"][item["id"]] = item
        except Exception as error:  # noqa: BLE001 - one skill must not stop the others
            failed.append(skill_id)
            print(f"    ! {skill_id}: {error}", file=sys.stderr)

    if not args.dry_run:
        write_json(args.lock, lock, indent=2)
        print(f"    lock: {args.lock} ({len(lock['skills'])} skills)")

    if failed:
        print(f"    failed: {', '.join(failed)}", file=sys.stderr)
        return 1 if args.strict else 0
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
