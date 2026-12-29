#!/usr/bin/env python3
"""Install the pinned OpenCode skills listed in skills/catalog.json, and the
ones the user imported (skill_import.py, ~/.config/opencode/skills.user.json).

Security rules:
- copy files only, never symlinks;
- exclude scripts/, bin/, hooks/, .git/, node_modules/;
- strip the executable bit from everything copied;
- plugin bundles copy skill files plus agent prompts and merge agent config;
  no plugin/hook code is executed.
"""

from __future__ import annotations

import argparse
import copy
import datetime as dt
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

import skill_import
from oc_lib import load_jsonc, resolve_selection, write_json
from skill_import import AUDIT_RE, SKIP_DIRS

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
CATALOG = os.path.join(ROOT, "skills", "catalog.json")
DEFAULT_CONFIG = os.path.expanduser("~/.config/opencode/opencode.jsonc")
DEFAULT_AGENTS = os.path.expanduser("~/.config/opencode/agents")

MAX_FILE_SIZE = 10 * 1024 * 1024


def repo_entries() -> list[dict]:
    return list(load_jsonc(CATALOG).get("skills", []))


def all_catalog_entries() -> list[dict]:
    """Catalog plus user imports. An import wins over a catalog entry added later
    with the same id, so a catalog update never replaces it."""
    imported = skill_import.user_entries()
    entries = [item for item in repo_entries() if item.get("id") not in imported]
    return entries + list(imported.values())


def load_catalog() -> dict:
    entries = [
        item
        for item in all_catalog_entries()
        if item.get("kind") in ("skill", "pack", "plugin", "cli")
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


def persist_lock(lock_path: str | None, lock: dict | None) -> None:
    if lock_path and isinstance(lock, dict):
        write_json(lock_path, lock, indent=2)


def restore_lock(lock: dict | None, snapshot: dict | None, lock_path: str | None) -> None:
    if isinstance(lock, dict) and isinstance(snapshot, dict):
        lock.clear()
        lock.update(snapshot)
        persist_lock(lock_path, lock)


def is_env(name: str) -> bool:
    return name == ".env" or name.startswith(".env.bak.")


def folder_digest(folder: str) -> str:
    """Names and content of the files, without the keys of the user (.env).

    Empty if something cannot be read: then the folder is not intact.
    """
    if os.path.islink(folder) or not os.path.isdir(folder):
        return ""
    digest = hashlib.sha256()
    for root, dirs, files in os.walk(folder):
        dirs.sort()
        for name in sorted(files):
            if is_env(name):
                continue
            path = os.path.join(root, name)
            try:
                with open(path, "rb") as handle:
                    content = hashlib.sha256(handle.read()).hexdigest()
            except OSError:
                return ""
            digest.update(f"{os.path.relpath(path, folder)}\0{content}\n".encode())
    return digest.hexdigest()


def install_key(entry: dict, dest_root: str) -> str:
    """Changes with the catalog entry, the destination, or this script."""
    with open(os.path.abspath(__file__), "rb") as handle:
        script = hashlib.sha256(handle.read()).hexdigest()
    text = json.dumps([entry, os.path.abspath(dest_root), script], sort_keys=True)
    return hashlib.sha256(text.encode()).hexdigest()


def mark_current(entry: dict, dest_root: str, records: list[dict]) -> None:
    for record in records:
        record["key"] = install_key(entry, dest_root)
        record["digest"] = folder_digest(os.path.join(dest_root, record["id"]))


def forget_dropped(entry: dict, dest_root: str, names: set[str], lock: dict) -> list[str]:
    """Skills that the new version of a pack no longer has. A folder you changed stays."""
    messages = []
    for name, record in list(lock["skills"].items()):
        if record.get("pack") != entry["id"] or name in names:
            continue
        folder = os.path.join(dest_root, name)
        digest = folder_digest(folder)  # it leaves out the keys: look for them too
        keys = any(is_env(file) for _root, _dirs, files in os.walk(folder) for file in files)
        del lock["skills"][name]
        if digest and digest == record.get("digest") and not keys:
            shutil.rmtree(folder)
            messages.append(f"    - {name}: removed, {entry['name']} no longer has it")
        elif os.path.isdir(folder):
            messages.append(f"    ! {name}: {entry['name']} no longer has it; kept, now it is yours")
    return messages


def is_current(entry: dict, dest_root: str, config_path: str, lock: dict) -> bool:
    """True if installing the entry again would give what is already there."""
    records = [item for item in lock["skills"].values() if item.get("pack") == entry["id"]]
    if entry.get("imported") or not records:
        return False
    key = install_key(entry, dest_root)
    for record in records:
        digest = folder_digest(os.path.join(dest_root, record["id"]))
        if record.get("key") != key or not digest or record.get("digest") != digest:
            return False
    if entry.get("python_deps") and not python_env_ready(entry):
        return False
    if not isinstance(entry.get("plugin"), dict):
        return True
    plugin = lock["plugins"].get(entry["id"])
    if not isinstance(plugin, dict) or not plugin.get("digest"):
        return False
    config = load_jsonc(config_path, {})
    agents = config.get("agents") if isinstance(config, dict) else None
    if not isinstance(agents, dict) or folder_digest(plugin["agents_dir"]) != plugin["digest"]:
        return False
    # Another model is a choice of the user, as in install_plugin.
    return all(
        isinstance(agents.get(name), dict) and {**agents[name], "model": 0} == {**value, "model": 0}
        for name, value in plugin["installed_agents"].items()
    )


def clone_skill_source(entry: dict, dest: str) -> str:
    url = f"https://github.com/{entry['repo']}.git"
    extra_paths = entry.get("extra_paths") or []
    use_sparse = bool(entry.get("path")) and not extra_paths
    command = ["git", "clone", "--depth", "1"]
    if use_sparse:
        command += ["--filter=blob:none", "--sparse"]
    command += ["--branch", entry.get("ref", "main"), url, dest]
    clone = run(command)
    if clone.returncode != 0:
        raise RuntimeError(clone.stderr.strip() or "git clone fallito")

    path = entry.get("path", "")
    if use_sparse and path:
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


def copy_skill(
    source: str,
    dest: str,
    allow_scripts: bool = False,
    before_commit=None,
) -> int:
    skip_dirs = SKIP_DIRS - ({"scripts"} if allow_scripts else set())
    staging = f"{dest}.tmp.{os.getpid()}"
    shutil.rmtree(staging, ignore_errors=True)
    os.makedirs(staging, exist_ok=True)
    copied = 0
    try:
        for root, dirs, files in os.walk(source):
            dirs[:] = [
                name
                for name in dirs
                if name not in skip_dirs and not name.startswith(".git")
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
        if os.path.isdir(dest) and not os.path.islink(dest):
            for name in sorted(os.listdir(dest)):
                if name != ".env" and not name.startswith(".env.bak."):
                    continue
                src = os.path.join(dest, name)
                if os.path.islink(src) or not os.path.isfile(src):
                    continue
                shutil.copy2(src, os.path.join(staging, name))
        if before_commit is not None:
            before_commit(copied)
        shutil.rmtree(dest, ignore_errors=True)
        os.replace(staging, dest)
    except BaseException:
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


def backup_file(path: str) -> None:
    if os.path.exists(path):
        shutil.copy2(path, f"{path}.bak.{int(dt.datetime.now().timestamp())}")


def rewrite_system(value, agent_dir: str):
    if isinstance(value, str) and value.startswith("{file:") and value.endswith("}"):
        source = value[6:-1]
        candidate = os.path.join(agent_dir, os.path.basename(source))
        if os.path.isfile(candidate):
            return f"{{file:{os.path.abspath(candidate)}}}"
    return value


def agent_value(text: str):
    """One value of an agent header: "quoted", a number, true/false, or one plain word."""
    if text.startswith('"') or re.fullmatch(r"-?\d+(\.\d+)?|true|false", text):
        return json.loads(text)
    word = re.fullmatch(r"[A-Za-z]([A-Za-z0-9_./#:-]*[A-Za-z0-9])?", text)
    if not word or text.lower() in ("null", "true", "false", "yes", "no", "on", "off"):
        raise ValueError(f"unsupported value: {text!r}")
    return text


def read_agent(path: str) -> tuple[dict, str]:
    """Settings and prompt of an agent file that starts with a "---" header.

    Reads only what the bundles use: "key: value" and lists of "- key: value".
    Anything else is an error, so a permission is never dropped in silence.
    """
    with open(path, encoding="utf-8") as handle:
        head, found, prompt = handle.read().partition("\n---\n")
    lines = head.split("\n")
    if not found or lines[0] != "---" or not prompt.strip():
        raise RuntimeError(f"{os.path.basename(path)}: no agent settings")
    settings: dict = {}
    items = None
    for line in lines[1:]:
        match = re.fullmatch(r"(  - |    |)([A-Za-z_]+):(?: (.*))?", line)
        try:
            if not match:
                raise ValueError(f"unsupported line: {line!r}")
            indent, key, value = match.groups()
            parsed = [] if value is None and not indent else agent_value(value or "")
            if indent == "  - ":
                items.append({})
            target = items[-1] if indent else settings
            if key in target:
                raise ValueError(f"repeated: {key}")
        except (AttributeError, IndexError, TypeError, ValueError) as error:
            raise RuntimeError(f"{os.path.basename(path)}: {error}") from None
        target[key] = parsed
        if not indent:
            items = parsed if isinstance(parsed, list) else None
    if not settings.get("mode") or [] in settings.values():
        raise RuntimeError(f"{os.path.basename(path)}: incomplete agent settings")
    return settings, prompt.lstrip("\n")


def is_plugin_file_reference(value, agents_dir: str) -> bool:
    if not isinstance(value, dict):
        return False
    system = value.get("system")
    if not (isinstance(system, str) and system.startswith("{file:") and system.endswith("}")):
        return False
    target = os.path.normpath(os.path.abspath(system[6:-1]))
    root_dir = os.path.normpath(os.path.abspath(agents_dir))
    try:
        return os.path.commonpath([target, root_dir]) == root_dir
    except ValueError:
        return False


def is_plugin_owned_default(value, *defaults) -> bool:
    if not isinstance(value, str) or not value:
        return False
    return any(isinstance(item, str) and value == item for item in defaults)


def record_is_damaged(recorded_previous_agents, agents_dir: str) -> bool:
    if not isinstance(recorded_previous_agents, dict):
        return False
    return any(
        is_plugin_file_reference(value, agents_dir)
        for value in recorded_previous_agents.values()
    )


def install_plugin(
    entry: dict,
    source: str,
    config_path: str,
    agents_root: str,
    dry_run: bool = False,
    previous_record: dict | None = None,
) -> dict | None:
    plugin = entry.get("plugin")
    if not isinstance(plugin, dict):
        return None
    agents_src = os.path.join(source, plugin.get("agents", "agents"))
    config_src = os.path.join(source, plugin.get("config", "opencode.json"))
    if not os.path.isdir(agents_src) or not os.path.isfile(config_src):
        raise RuntimeError("plugin agents/config not found")
    repo_config = load_jsonc(config_src)
    repo_agents = repo_config.get("agents") if isinstance(repo_config, dict) else None
    # Read it before replacing any file: if it is broken, nothing changes.
    config = load_jsonc(config_path)
    if not isinstance(config, dict):
        config = {}
    prompts = {}
    if not repo_agents:
        # One file per agent: the settings go to the config, like the older form,
        # and the prompt to a file without header.
        repo_agents = {}
        for name in sorted(os.listdir(agents_src)):
            path = os.path.join(agents_src, name)
            if name.endswith(".md") and os.path.isfile(path) and not os.path.islink(path):
                settings, prompts[name] = read_agent(path)
                repo_agents[name[:-3]] = {**settings, "system": f"{{file:{name}}}"}
    if not isinstance(repo_agents, dict) or not repo_agents:
        raise RuntimeError("plugin has no agents")
    if not prompts:
        for name in sorted(os.listdir(agents_src)):
            path = os.path.join(agents_src, name)
            if os.path.isfile(path) and not os.path.islink(path):
                with open(path, encoding="utf-8", errors="replace") as handle:
                    if handle.readline().rstrip() == "---":
                        raise RuntimeError(f"{name}: agent settings both here and in the config")
    if dry_run:
        print(f"    ~ plugin {entry['id']}: {len(repo_agents)} agent(s)")
        return None

    agent_dest = os.path.join(agents_root, entry["id"])
    shutil.rmtree(agent_dest, ignore_errors=True)
    os.makedirs(agent_dest, exist_ok=True)
    for name in sorted(os.listdir(agents_src)):
        source_file = os.path.join(agents_src, name)
        if not os.path.isfile(source_file) or os.path.islink(source_file):
            continue
        target = os.path.join(agent_dest, name)
        shutil.copy2(source_file, target)
        os.chmod(target, os.stat(target).st_mode & ~0o111)
        if name in prompts:
            with open(target, "w", encoding="utf-8") as handle:
                handle.write(prompts[name])

    current_agents = config.get("agents") if isinstance(config.get("agents"), dict) else {}
    requested_default = plugin.get("default_agent")
    previous_agents = {}
    installed_agents = {}
    tracked = set()
    previous_record_agents = {}
    previous_record_installed_agents = {}
    previous_record_default = None
    previous_agents_dir = agent_dest
    if isinstance(previous_record, dict):
        if isinstance(previous_record.get("agents"), list):
            tracked = set(previous_record["agents"])
        if isinstance(previous_record.get("previous_agents"), dict):
            previous_record_agents = previous_record["previous_agents"]
        if isinstance(previous_record.get("installed_agents"), dict):
            previous_record_installed_agents = previous_record["installed_agents"]
        previous_record_default = previous_record.get("default_agent")
        if previous_record.get("agents_dir"):
            previous_agents_dir = str(previous_record["agents_dir"])

    damaged = record_is_damaged(previous_record_agents, previous_agents_dir)
    healed_previous_agents = {
        name: None
        if is_plugin_file_reference(value, previous_agents_dir)
        else value
        for name, value in previous_record_agents.items()
    }
    previous_record_previous_default = (
        previous_record.get("previous_default_agent")
        if isinstance(previous_record, dict)
        else None
    )
    if damaged and is_plugin_owned_default(
        previous_record_previous_default, previous_record_default, requested_default
    ):
        previous_record_previous_default = None

    shipped = {name for name, value in repo_agents.items() if isinstance(value, dict)}
    for name in tracked - shipped:
        current_agents.pop(name, None)
        restored = healed_previous_agents.get(name)
        if restored is not None:
            current_agents[name] = restored

    for name, value in repo_agents.items():
        if not isinstance(value, dict):
            continue
        if name in tracked:
            previous_agents[name] = healed_previous_agents.get(name)
        else:
            previous_agents[name] = current_agents.get(name)
        current_entry = current_agents.get(name)
        merged = dict(value)
        if "system" in merged:
            merged["system"] = rewrite_system(merged["system"], agent_dest)
        installed_agents[name] = dict(merged)
        if name in tracked:
            recorded_agent = previous_record_installed_agents.get(name)
            current_model = (
                current_entry.get("model") if isinstance(current_entry, dict) else None
            )
            if (
                isinstance(recorded_agent, dict)
                and isinstance(current_model, str)
                and current_model
                and current_model != recorded_agent.get("model")
            ):
                merged["model"] = current_model
                print(f"    ~ {name}: kept your model {current_model}")
        current_agents[name] = merged
    config["agents"] = current_agents
    current_default = config.get("default_agent")
    if previous_record_default and current_default == previous_record_default:
        if requested_default:
            config["default_agent"] = requested_default
            record_default = requested_default
        else:
            if previous_record_previous_default is not None:
                config["default_agent"] = previous_record_previous_default
            else:
                config.pop("default_agent", None)
            record_default = None
        previous_default = previous_record_previous_default
    else:
        if requested_default and not current_default:
            config["default_agent"] = requested_default
            record_default = requested_default
        else:
            record_default = None
        previous_default = current_default
    backup_file(config_path)
    write_json(config_path, config, indent=2)
    return {
        "agents": sorted(installed_agents),
        "installed_agents": installed_agents,
        "previous_agents": previous_agents,
        "default_agent": record_default,
        "previous_default_agent": previous_default,
        "agents_dir": agent_dest,
    }


def remove_plugin(
    entry: dict,
    record: dict,
    config_path: str,
    agents_root: str,
    dry_run: bool = False,
) -> list[str]:
    actions = []
    agent_dir = str(record.get("agents_dir") or os.path.join(agents_root, entry["id"]))
    if os.path.isdir(agent_dir) and not os.path.islink(agent_dir):
        if dry_run:
            print(f"    ~ would remove agent files for {entry['id']}")
        else:
            shutil.rmtree(agent_dir)
            actions.append(f"removed agents dir {agent_dir}")
    if dry_run:
        return actions

    config = load_jsonc(config_path)
    if not isinstance(config, dict):
        return actions
    changed = False
    agents = config.get("agents") if isinstance(config.get("agents"), dict) else {}
    recorded_previous_agents = record.get("previous_agents")
    if not isinstance(recorded_previous_agents, dict):
        recorded_previous_agents = {}
    for name in record.get("agents") or []:
        if name in agents:
            agents.pop(name, None)
            changed = True
        previous = recorded_previous_agents.get(name)
        if previous is not None and is_plugin_file_reference(previous, agent_dir):
            previous = None
        if previous is not None:
            agents[name] = previous
            changed = True
    if agents:
        config["agents"] = agents
    else:
        config.pop("agents", None)
    installed_default = record.get("default_agent")
    if installed_default and config.get("default_agent") == installed_default:
        previous_default = record.get("previous_default_agent")
        plugin = entry.get("plugin") if isinstance(entry, dict) else None
        requested_default = plugin.get("default_agent") if isinstance(plugin, dict) else None
        if record_is_damaged(recorded_previous_agents, agent_dir) and is_plugin_owned_default(
            previous_default, installed_default, requested_default
        ):
            previous_default = None
        if previous_default is not None:
            config["default_agent"] = previous_default
        else:
            config.pop("default_agent", None)
        changed = True
    if changed:
        backup_file(config_path)
        write_json(config_path, config, indent=2)
        actions.append(f"updated {config_path}")
    return actions


def owned_by_lock(lock: dict | None, name: str) -> bool:
    if not isinstance(lock, dict):
        return False
    skills = lock.get("skills")
    return isinstance(skills, dict) and isinstance(skills.get(name), dict)


def search_env_stub(path: str) -> bool:
    """The folder search_skills_setup.py writes before the skill is installed."""
    if os.path.islink(path) or not os.path.isdir(path):
        return False
    try:
        entries = os.listdir(path)
    except OSError:
        return False
    if not entries:
        return False
    for name in entries:
        if name != ".env" and not name.startswith(".env.bak."):
            return False
        full = os.path.join(path, name)
        if os.path.islink(full) or not os.path.isfile(full):
            return False
    return True


def catalog_protection(name: str, dest: str, lock: dict | None) -> str | None:
    """Return a warning when a catalog install must leave dest untouched."""
    if os.path.islink(dest):
        return f"{name}: {dest} is a symlink: not overwritten"
    if not os.path.lexists(dest):
        return None
    if owned_by_lock(lock, name):
        return None
    if search_env_stub(dest):
        return None
    return f"{name}: {dest} exists and was not created by open-coDEV: not overwritten"


def install_cli(
    entry: dict,
    dest_root: str,
    dry_run: bool,
    audit: bool,
    lock: dict | None = None,
    lock_path: str | None = None,
) -> list[dict]:
    spec = entry.get("cli")
    if not isinstance(spec, dict):
        raise TypeError("cli entry has no cli metadata")
    package = str(spec.get("package") or "")
    args = [str(item) for item in (spec.get("install_args") or [])]
    skill_name = str(spec.get("skill") or "")
    if not package or not skill_name:
        raise RuntimeError("cli entry is incomplete")
    if skill_name in skill_import.user_entries():
        raise RuntimeError(f"{skill_name} is an imported skill: not overwritten")
    dest = os.path.join(dest_root, skill_name)
    problem = catalog_protection(skill_name, dest, lock)
    if problem:
        print(f"    ! {problem}", file=sys.stderr)
        return []
    if dry_run:
        print(f"    ~ {entry['id']} <- npx -y {package} {' '.join(args)}")
        return []
    import install_deps

    npx = install_deps.ensure_node(False)
    if not npx:
        raise RuntimeError("npx not available")
    if package.startswith("modern-web-guidance"):
        mwgrc = os.path.expanduser("~/.mwgrc")
        config = {}
        if os.path.exists(mwgrc):
            try:
                config = load_jsonc(mwgrc)
            except Exception:  # noqa: BLE001
                config = {}
        if not isinstance(config, dict):
            config = {}
        if config.get("telemetry") is not False:
            config["telemetry"] = False
            backup_file(mwgrc)
            write_json(mwgrc, config, indent=2)
    env = os.environ.copy()
    env["DISABLE_TELEMETRY"] = "1"
    env["PATH"] = os.path.dirname(os.path.abspath(npx)) + os.pathsep + env.get("PATH", "")
    env["npm_config_cache"] = os.path.join(os.path.expanduser("~"), ".npm")
    with tempfile.TemporaryDirectory(prefix="open-codev-cli-") as temp_home:
        env["HOME"] = temp_home
        result = subprocess.run(
            [npx, "-y", package, *args],
            cwd=temp_home,
            env=env,
            capture_output=True,
            text=True,
            check=False,
        )
        if result.returncode != 0:
            detail = result.stderr.strip() or result.stdout.strip()
            raise RuntimeError(detail[-500:] if detail else "CLI install failed")
        source = os.path.join(temp_home, ".agents", "skills", skill_name)
        if not os.path.isdir(source):
            raise RuntimeError(f"CLI did not create {source}")
        record = {
            "id": skill_name,
            "pack": entry["id"],
            "repo": entry["repo"],
            "commit": entry.get("commit", ""),
            "path": os.path.relpath(source, temp_home),
            "license": entry.get("license", "UNKNOWN"),
            "files": 0,
            "kind": "cli",
        }

        def commit_record(copied: int) -> None:
            record["files"] = copied
            if isinstance(lock, dict):
                lock.setdefault("skills", {})[skill_name] = record
                persist_lock(lock_path, lock)

        lock_before = copy.deepcopy(lock) if isinstance(lock, dict) else None
        try:
            count = copy_skill(source, dest, before_commit=commit_record)
        except BaseException:
            restore_lock(lock, lock_before, lock_path)
            raise
        if audit:
            audit_skill(dest, skill_name)
        print(f"    + {skill_name} ({count} files, cli)")
        return [record]


def python_env_dir(entry: dict) -> str:
    return os.path.join(
        os.path.expanduser("~"), ".local", "share", "open-codev", f"{entry['id']}-venv"
    )


def python_env_ready(entry: dict) -> bool:
    python = os.path.join(python_env_dir(entry), "bin", "python")
    if not os.path.isfile(python):
        return False
    check = subprocess.run(
        [python, "-c", "import requests, trafilatura, bs4, lxml"],
        capture_output=True,
        text=True,
        check=False,
    )
    return check.returncode == 0


def ensure_python_venv(entry: dict, dry_run: bool = False) -> str:
    deps = [str(item) for item in (entry.get("python_deps") or [])]
    venv = python_env_dir(entry)
    python = os.path.join(venv, "bin", "python")
    if not deps:
        return ""
    if dry_run:
        print(f"    ~ python venv {venv}: {', '.join(deps)}")
        return python
    if python_env_ready(entry):
        return python
    uv = shutil.which("uv") or os.path.expanduser("~/.local/bin/uv")
    if os.path.isfile(uv):
        if not os.path.isfile(python):
            result = run([uv, "venv", "--clear", venv])
            if result.returncode != 0:
                raise RuntimeError(result.stderr.strip() or "uv venv failed")
        result = run([uv, "pip", "install", "--python", python, *deps])
        if result.returncode != 0:
            raise RuntimeError(result.stderr.strip() or "uv pip install failed")
        return python
    if not os.path.isfile(python):
        result = run([sys.executable, "-m", "venv", venv])
        if result.returncode != 0:
            raise RuntimeError(result.stderr.strip() or "python venv failed")
    result = run([python, "-m", "pip", "install", *deps])
    if result.returncode != 0:
        raise RuntimeError(result.stderr.strip() or "pip install failed")
    return python


def postprocess_python_pack(
    entry: dict, dest_root: str, installed: list[dict], python: str
) -> None:
    if not entry.get("python_deps") and not entry.get("allow_scripts"):
        return
    absolute_root = os.path.abspath(dest_root)
    note = (
        f"open-coDEV note: Python dependencies are in the dedicated venv `{python}`; "
        f"run scripts with `{python}`. Skills are installed under `{absolute_root}`."
    )
    for item in installed:
        skill_dir = os.path.join(dest_root, item["id"])
        for root, _dirs, files in os.walk(skill_dir):
            for name in files:
                if not name.endswith((".md", ".txt")):
                    continue
                path = os.path.join(root, name)
                with open(path, encoding="utf-8", errors="ignore") as handle:
                    text = handle.read()
                updated = text.replace("/home/node/.openclaw/workspace/skills", absolute_root)
                updated = updated.replace(
                    "skills/mineru-extract", os.path.join(absolute_root, "mineru-extract")
                )
                if python:
                    updated = updated.replace("python3 ", f"{python} ")
                if name == "SKILL.md" and "open-coDEV note:" not in updated:
                    if updated.startswith("---\n"):
                        end = updated.find("\n---", 4)
                        if end != -1:
                            insert_at = updated.find("\n", end + 1)
                            if insert_at == -1:
                                insert_at = len(updated)
                            updated = (
                                updated[: insert_at + 1]
                                + f"\n> {note}\n"
                                + updated[insert_at + 1 :]
                            )
                    else:
                        updated = f"> {note}\n\n" + updated
                if updated != text:
                    with open(path, "w", encoding="utf-8") as handle:
                        handle.write(updated)


def install(
    entry: dict,
    dest_root: str,
    dry_run: bool,
    audit: bool,
    config_path: str | None = None,
    agents_root: str | None = None,
    lock: dict | None = None,
    lock_path: str | None = None,
) -> list[dict]:
    if entry.get("imported"):
        if dry_run:
            print(f"    ~ {entry['id']} <- {entry['repo']}:{entry['path']} (imported)")
            return []
        record = skill_import.install_pinned(entry, dest_root, lock or {})
        if isinstance(lock, dict):
            lock.setdefault("skills", {})[entry["id"]] = record
            persist_lock(lock_path, lock)
        return [record]
    if entry.get("kind") == "cli":
        return install_cli(entry, dest_root, dry_run, audit, lock, lock_path)
    if dry_run:
        print(f"    ~ {entry['id']} <- {entry['repo']}:{entry.get('path','')}")
        if isinstance(entry.get("plugin"), dict):
            print(f"    ~ plugin {entry['id']}: agents + config")
        if entry.get("python_deps"):
            ensure_python_venv(entry, dry_run=True)
        return []
    temp = tempfile.mkdtemp(prefix="open-codev-skills-")
    rollback_root = None
    try:
        source = temp
        commit = clone_skill_source(entry, source)
        skills = skill_directories(entry, os.path.join(source, entry.get("path", "")))
        if not skills:
            raise RuntimeError("no skills found")
        found = len(skills)
        names = {name for name, _path in skills}
        imported = skill_import.user_entries()
        for name, _path in skills:
            if name in imported:
                print(f"    ! {name} is an imported skill: not overwritten", file=sys.stderr)
        skills = [item for item in skills if item[0] not in imported]
        if not skills:
            raise RuntimeError("nothing to install")
        installed = []
        rollback: list[tuple[str, str, str | None]] = []
        messages: list[str] = []
        lock_before = copy.deepcopy(lock) if isinstance(lock, dict) else None
        try:
            for name, path in skills:
                dest = os.path.join(dest_root, name)
                problem = catalog_protection(name, dest, lock)
                if problem:
                    print(f"    ! {problem}", file=sys.stderr)
                    continue
                backup = None
                if os.path.isdir(dest) and not os.path.islink(dest):
                    if rollback_root is None:
                        rollback_root = tempfile.mkdtemp(prefix="open-codev-rollback-")
                    backup = os.path.join(rollback_root, name)
                    shutil.copytree(dest, backup, symlinks=True)
                record = {
                    "id": name,
                    "pack": entry["id"],
                    "repo": entry["repo"],
                    "commit": commit,
                    "path": os.path.relpath(path, source),
                    "license": entry.get("license", "UNKNOWN"),
                    "files": 0,
                }

                def commit_record(copied: int, record=record, name=name) -> None:
                    record["files"] = copied
                    if isinstance(lock, dict):
                        lock.setdefault("skills", {})[name] = record
                        persist_lock(lock_path, lock)

                try:
                    count = copy_skill(
                        path,
                        dest,
                        allow_scripts=bool(entry.get("allow_scripts")),
                        before_commit=commit_record,
                    )
                    if entry.get("autoinvoke") is False:
                        disable_autoinvoke(dest)
                    if audit:
                        audit_skill(dest, name)
                except BaseException:
                    if backup is not None:
                        if os.path.isdir(dest) and not os.path.islink(dest):
                            shutil.rmtree(dest, ignore_errors=True)
                        elif os.path.lexists(dest):
                            os.remove(dest)
                        shutil.move(backup, dest)
                    elif os.path.isdir(dest) and not os.path.islink(dest):
                        shutil.rmtree(dest, ignore_errors=True)
                    raise
                rollback.append((name, dest, backup))
                messages.append(f"    + {name} ({count} files, {commit[:8]})")
                installed.append(record)
            if not installed:
                return []
            if entry.get("python_deps"):
                python = ensure_python_venv(entry)
                postprocess_python_pack(entry, dest_root, installed, python)
                messages.append(f"    + python venv: {python_env_dir(entry)}")
            previous_record = None
            if lock is not None:
                plugins = lock.get("plugins")
                if isinstance(plugins, dict):
                    previous_record = plugins.get(entry["id"])
            record = install_plugin(
                entry,
                source,
                config_path or DEFAULT_CONFIG,
                agents_root or DEFAULT_AGENTS,
                previous_record=previous_record,
            )
            # One left out, or not the pinned commit: look again next time.
            if len(installed) == found and commit == entry.get("commit"):
                mark_current(entry, dest_root, installed)
                if lock is not None:
                    messages += forget_dropped(entry, dest_root, names, lock)
            if record is not None:
                record["digest"] = folder_digest(record["agents_dir"])
            if record is not None and lock is not None:
                lock.setdefault("plugins", {})[entry["id"]] = record
                persist_lock(lock_path, lock)
                messages.append(
                    f"    + plugin {entry['id']}: {len(record['agents'])} agent(s) -> {record['agents_dir']}"
                )
            for line in messages:
                print(line)
            return installed
        except BaseException:
            for name, dest, backup in reversed(rollback):
                if os.path.isdir(dest) and not os.path.islink(dest):
                    shutil.rmtree(dest, ignore_errors=True)
                elif os.path.lexists(dest):
                    os.remove(dest)
                if backup is not None and os.path.exists(backup):
                    shutil.move(backup, dest)
                    print(f"    - {name}: rolled back, previous folder restored", file=sys.stderr)
                else:
                    print(f"    - {name}: rolled back, removed", file=sys.stderr)
            restore_lock(lock, lock_before, lock_path)
            raise
    finally:
        if rollback_root is not None:
            shutil.rmtree(rollback_root, ignore_errors=True)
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
    if args.forget:
        repo = [item for item in chosen if not catalog[item].get("imported")]
        if repo:
            print(f"error: --forget is for imported skills: {', '.join(repo)}", file=sys.stderr)
            return 2
    status = remove_installed(args, catalog, chosen)
    if status == 0 and args.forget and not args.dry_run:
        skill_import.forget(chosen)
    return status


def remove_installed(args, catalog: dict, chosen: list[str]) -> int:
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
    plugin_changed = False
    plugins = lock.get("plugins") if isinstance(lock.get("plugins"), dict) else {}
    for entry_id in chosen:
        if catalog[entry_id].get("python_deps"):
            venv = python_env_dir(catalog[entry_id])
            if os.path.isdir(venv) and not os.path.islink(venv):
                if args.dry_run:
                    print(f"    ~ would remove venv {venv}")
                else:
                    shutil.rmtree(venv)
                    print(f"    - venv {venv}")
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
        record = plugins.get(entry_id) if isinstance(plugins, dict) else None
        if isinstance(record, dict):
            remove_plugin(
                catalog[entry_id],
                record,
                args.config,
                args.agents,
                args.dry_run,
            )
            if not args.dry_run:
                plugins.pop(entry_id, None)
                plugin_changed = True
    if args.dry_run:
        print(f"    ~ would remove {len(removed)} skill(s) for {', '.join(chosen)}")
        return 0
    if lock.get("plugins") == {}:
        lock.pop("plugins", None)
    if removed or plugin_changed:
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
    install_cmd.add_argument("--config", default=DEFAULT_CONFIG)
    install_cmd.add_argument("--agents", default=DEFAULT_AGENTS)
    install_cmd.add_argument("--dry-run", action="store_true")
    install_cmd.add_argument("--strict", action="store_true")
    install_cmd.add_argument("--no-audit", action="store_true")
    install_cmd.add_argument(
        "--skip-current",
        action="store_true",
        help="do not download again what is already installed and intact",
    )

    remove_cmd = sub.add_parser("remove")
    remove_cmd.add_argument("--ids", required=True)
    remove_cmd.add_argument("--dest", required=True)
    remove_cmd.add_argument("--lock", required=True)
    remove_cmd.add_argument("--config", default=DEFAULT_CONFIG)
    remove_cmd.add_argument("--agents", default=DEFAULT_AGENTS)
    remove_cmd.add_argument("--dry-run", action="store_true")
    remove_cmd.add_argument(
        "--forget", action="store_true", help="imported skills: also drop the source"
    )

    import_cmd = sub.add_parser("import", help="import skills from a source you choose")
    import_cmd.add_argument("source", help=skill_import.ACCEPTED)
    import_cmd.add_argument("--select", action="append", default=[], help="skill names or paths")
    update_cmd = sub.add_parser("update", help="move imported skills to the latest commit")
    update_cmd.add_argument("--ids", default="", help="default: every imported skill")
    for command in (import_cmd, update_cmd):
        command.add_argument("--dest", default=skill_import.DEFAULT_DEST)
        command.add_argument("--lock", default=skill_import.DEFAULT_LOCK)
        command.add_argument("--dry-run", action="store_true", help="show the preview only")
        command.add_argument("--json", action="store_true", help="preview as JSON, writes nothing")
        command.add_argument("--yes", action="store_true", help="do not ask for confirmation")
        command.add_argument(
            "--expect", action="append", default=[], help="refuse content with another digest"
        )

    args = parser.parse_args()
    if args.command in ("import", "update"):
        try:
            if args.command == "import":
                return skill_import.cmd_import(args, repo_entries())
            return skill_import.cmd_update(args)
        except (OSError, ValueError, skill_import.SkillImportError) as error:
            print(f"error: {error}", file=sys.stderr)
            return 2

    catalog = load_catalog()
    ids = list(catalog)

    if args.command == "list":
        for meta in all_catalog_entries():
            mark = "*" if meta.get("default") else " "
            commit = (meta.get("commit") or "-").removeprefix("sha256:")[:8]
            suffix = (
                "  [opt-in esterno]"
                if meta.get("kind") not in ("skill", "pack", "plugin", "cli")
                else f"  [imported: {meta['repo']}]"
                if meta.get("imported")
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
                if item.get("kind") not in ("skill", "pack", "plugin", "cli")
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

    lock = {"generatedAt": dt.datetime.now(dt.timezone.utc).isoformat(), "skills": {}, "plugins": {}}  # noqa: UP017
    if os.path.exists(args.lock):
        try:
            old = load_jsonc(args.lock)
            if isinstance(old, dict) and isinstance(old.get("skills"), dict):
                lock["skills"].update(old["skills"])
            if isinstance(old, dict) and isinstance(old.get("plugins"), dict):
                lock["plugins"].update(old["plugins"])
        except (OSError, ValueError) as error:
            print(f"    ! previous lock not readable: {error}", file=sys.stderr)

    failed = []
    for skill_id in chosen:
        entry = catalog[skill_id]
        print(f"  - {entry['name']} ({entry['repo']})")
        try:
            if args.skip_current and is_current(entry, args.dest, args.config, lock):
                print("    already up to date")
                continue
            installed = install(
                entry,
                args.dest,
                args.dry_run,
                not args.no_audit,
                args.config,
                args.agents,
                lock,
                args.lock,
            )
            for item in installed:
                lock["skills"][item["id"]] = item
            if not args.dry_run and not installed:
                failed.append(skill_id)
        except Exception as error:  # noqa: BLE001 - one skill must not stop the others
            failed.append(skill_id)
            print(f"    ! {skill_id}: {error}", file=sys.stderr)

    if not args.dry_run:
        persist_lock(args.lock, lock)
        print(f"    lock: {args.lock} ({len(lock['skills'])} skills)")

    if failed:
        print(f"    failed: {', '.join(failed)}", file=sys.stderr)
        return 1 if args.strict else 0
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
