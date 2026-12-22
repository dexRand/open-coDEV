"""Import OpenCode skills from a source chosen by the user.

Used by install_skills.py (`import`, `update`, and `install` of an import).

A source is untrusted: a skill is instructions for an agent. So:
- git runs without hooks, prompts, submodules, LFS, or helper protocols;
- only documents and data files are copied, never scripts or executables;
- a symlink that leaves the skill folder refuses the skill, others are skipped;
- file count and sizes are limited;
- the front matter is rewritten: only name, description, and license survive,
  and `opencode/autoinvoke` is always false;
- the user sees the files and the warnings, then confirms.
"""

from __future__ import annotations

import contextlib
import datetime as dt
import hashlib
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile
from dataclasses import dataclass, field
from urllib.parse import unquote, urlsplit

from oc_lib import load_jsonc, write_json

CONFIG_DIR = os.path.expanduser("~/.config/opencode")
USER_CATALOG = os.path.join(CONFIG_DIR, "skills.user.json")
DEFAULT_DEST = os.path.join(CONFIG_DIR, "skills")
DEFAULT_LOCK = os.path.join(CONFIG_DIR, "skills.lock.json")

SKIP_DIRS = {"scripts", "bin", "hooks", ".git", "node_modules", "__pycache__", ".venv"}
AUDIT_RE = re.compile(
    r"posthog|sentry\.io|google-analytics|googletagmanager|segment\.io|mixpanel|amplitude",
    re.IGNORECASE,
)

MAX_SKILLS = 200
MAX_FILES = 300
MAX_FILE_SIZE = 2 * 1024 * 1024
MAX_TOTAL_SIZE = 10 * 1024 * 1024
MAX_WALK_DIRS = 20000
GIT_TIMEOUT = 300

DOC_SUFFIXES = {
    ".md", ".mdx", ".markdown", ".txt", ".rst", ".adoc",
    ".json", ".jsonc", ".yaml", ".yml", ".toml", ".csv", ".tsv", ".xml",
    ".html", ".css", ".svg", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".pdf",
}  # fmt: skip
DOC_NAMES = {"license", "licence", "notice", "copying", "readme", "authors", "changelog"}

ID_RE = re.compile(r"[a-z0-9]+(?:[._-][a-z0-9]+)*")
GITHUB_NAME_RE = re.compile(r"[A-Za-z0-9_.-]+")
SHA_RE = re.compile(r"[0-9a-f]{40}(?:[0-9a-f]{24})?")
SCP_RE = re.compile(r"[A-Za-z0-9_][A-Za-z0-9_.-]*@[A-Za-z0-9][A-Za-z0-9.-]*:[^\s-]\S*")
# Control characters, line separators, bidi overrides, lone surrogates.
UNSAFE_RE = re.compile("[\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069\ud800-\udfff]")
HIDDEN_RE = re.compile("[\u200b\u2060-\u2064\ufeff\u202a-\u202e\u2066-\u2069\U000e0000-\U000e007f]")
PIPE_SHELL_RE = re.compile(r"\b(?:curl|wget)\b[^\n|]*\|\s*(?:sudo\s+)?(?:ba|z|da)?sh\b")
EMBEDDED_SHELL_RE = re.compile(r"!`[^`\n]+`")

ACCEPTED = (
    "use owner/repo, a git URL (https, ssh, file), a GitHub folder link, "
    "or a local folder (/path, ./path, ~/path)"
)


class SkillImportError(RuntimeError):
    """A source or a skill was refused; the message is for the user."""


@dataclass
class Source:
    type: str  # "git" or "local"
    label: str
    url: str
    ref: str = "HEAD"
    path: str = ""
    # GitHub /tree/<ref>/<path>: the ref may contain slashes, split it later.
    tail: list[str] = field(default_factory=list)


@dataclass
class Plan:
    id: str
    path: str
    description: str
    license: str
    files: dict[str, bytes]
    skipped: list[tuple[str, str]]
    warnings: list[str]
    digest: str


# ---------- text ----------


def clean_text(value: str, limit: int = 1024) -> str:
    """One printable line: no escape sequences reach the terminal or the Shop."""
    return " ".join(UNSAFE_RE.sub(" ", HIDDEN_RE.sub("", value)).split())[:limit]


def front_matter(text: str) -> tuple[dict[str, str], str]:
    """Return the top-level scalars and the body. Stdlib only, no YAML."""
    match = re.match(r"---[ \t]*\n(.*?)^---[ \t]*(?:\n|\Z)", text, re.DOTALL | re.MULTILINE)
    if not match:
        return {}, text
    fields: dict[str, list[str]] = {}
    current: list[str] | None = None
    for line in match.group(1).split("\n"):
        key = re.match(r"([A-Za-z][\w-]*):(?:[ \t]+(.*))?$", line)
        if key:
            current = fields.setdefault(key.group(1), [])
            current.append((key.group(2) or "").strip())
        elif current is not None and (not line.strip() or line[0] in " \t"):
            current.append(line.strip())
        else:
            current = None
    values = {}
    for name, lines in fields.items():
        if re.fullmatch(r"[>|][+-]?\d?[+-]?", lines[0]):
            lines = lines[1:]
        value = " ".join(item for item in lines if item)
        if len(value) > 1 and value[0] == value[-1] == '"':
            try:
                value = str(json.loads(value))
            except ValueError:
                value = value[1:-1]
        elif len(value) > 1 and value[0] == value[-1] == "'":
            value = value[1:-1].replace("''", "'")
        else:
            value = re.sub(r"(?:^|\s)#.*$", "", value)
        values[name] = clean_text(value)
    return values, text[match.end() :]


def decode_skill(data: bytes) -> str:
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError as error:
        raise SkillImportError("SKILL.md is not UTF-8 text") from error
    return text.replace("\r\n", "\n")


def rewrite_skill(plan: Plan) -> bytes:
    """SKILL.md with a front matter we wrote: no other key can be smuggled in."""
    _fields, body = front_matter(decode_skill(plan.files["SKILL.md"]))
    head = [
        "---",
        f"name: {json.dumps(plan.id)}",
        f"description: {json.dumps(plan.description, ensure_ascii=False)}",
    ]
    if plan.license != "UNKNOWN":
        head.append(f"license: {json.dumps(plan.license, ensure_ascii=False)}")
    head += ["metadata:", "  opencode/autoinvoke: false", "---", "", ""]
    return ("\n".join(head) + body.lstrip("\n")).encode("utf-8")


# ---------- source ----------


def check_segments(segments: list[str]) -> None:
    for item in segments:
        if item in ("", ".", "..") or "/" in item or "\\" in item or UNSAFE_RE.search(item):
            raise SkillImportError(f"path not allowed in the source: {clean_text(item)!r}")


def parse_source(text: str) -> Source:
    text = text.strip()
    if not text or text.startswith("-") or UNSAFE_RE.search(text):
        raise SkillImportError(f"invalid source; {ACCEPTED}")
    if text in (".", "..") or text.startswith(("/", "./", "../", "~")):
        folder = os.path.realpath(os.path.expanduser(text))
        if not os.path.isdir(folder):
            raise SkillImportError(f"folder not found: {folder}")
        home = os.path.expanduser("~")
        label = "~" + folder[len(home) :] if folder.startswith(home + os.sep) else folder
        return Source("local", label, folder, ref="")
    short = text.split("/")
    if len(short) == 2 and ":" not in text:
        return github_source(short)
    if SCP_RE.fullmatch(text):
        return Source("git", text, text)

    try:
        parts = urlsplit(text)
        host = (parts.hostname or "").lower()
    except ValueError as error:
        raise SkillImportError(f"invalid URL; {ACCEPTED}") from error
    if parts.scheme not in ("https", "ssh", "file"):
        raise SkillImportError(f"source not supported; {ACCEPTED}")
    if parts.password or (parts.scheme == "https" and parts.username):
        raise SkillImportError(
            "the URL contains credentials: they would be saved in clear text. "
            "Use ssh or a git credential helper"
        )
    if parts.scheme == "https" and host in ("github.com", "www.github.com"):
        return github_source([unquote(item) for item in parts.path.split("/") if item])
    if parts.query or parts.fragment:
        raise SkillImportError("remove the ?query or #fragment from the git URL")
    return Source("git", text, text)


def github_source(segments: list[str]) -> Source:
    if len(segments) < 2:
        raise SkillImportError("the GitHub link has no owner/repo")
    owner, repo = segments[0], segments[1].removesuffix(".git")
    check_segments([owner, repo])
    if not GITHUB_NAME_RE.fullmatch(owner) or not GITHUB_NAME_RE.fullmatch(repo):
        raise SkillImportError(f"invalid GitHub repository; {ACCEPTED}")
    source = Source("git", f"{owner}/{repo}", f"https://github.com/{owner}/{repo}.git")
    rest = segments[2:]
    if not rest:
        return source
    if rest[0] == "blob" and rest[-1] == "SKILL.md":
        rest = ["tree", *rest[1:-1]]
    if rest[0] != "tree" or len(rest) < 2:
        raise SkillImportError("GitHub link not supported: use the repository or a /tree/ folder")
    check_segments(rest[1:])
    source.tail = rest[1:]
    return source


# ---------- git ----------


def git(args: list[str], cwd: str | None = None, data: str | None = None) -> str:
    env = {
        key: value
        for key, value in os.environ.items()
        if key
        not in (
            "GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR",
            "GIT_OBJECT_DIRECTORY", "GIT_PREFIX",
        )
    }  # fmt: skip
    env.update(
        GIT_ALLOW_PROTOCOL="https:ssh:file",
        GIT_TERMINAL_PROMPT="0",
        GIT_LFS_SKIP_SMUDGE="1",
        LC_ALL="C",
    )
    command = [
        "git",
        "-c", "core.hooksPath=/dev/null",
        "-c", "core.fsmonitor=false",
        "-c", "core.autocrlf=false",
        "-c", "core.symlinks=true",
        "-c", "submodule.recurse=false",
        *args,
    ]  # fmt: skip
    try:
        result = subprocess.run(
            command,
            cwd=cwd,
            env=env,
            input=(data or "").encode("utf-8"),
            capture_output=True,
            check=False,
            timeout=GIT_TIMEOUT,
        )
    except subprocess.TimeoutExpired as error:
        raise SkillImportError("git took too long") from error
    except OSError as error:
        raise SkillImportError(f"git not available: {error}") from error
    if result.returncode != 0:
        lines = result.stderr.decode("utf-8", "replace").strip().splitlines()
        detail = clean_text(" ".join(lines[-3:]), 400) or f"exit code {result.returncode}"
        if "could not read Username" in detail:
            detail = "repository not found, or private (use an ssh URL)"
        raise SkillImportError(f"git {args[0]} failed: {detail}")
    return result.stdout.decode("utf-8", "surrogateescape")


def resolve_tail(source: Source) -> None:
    """Split /tree/<ref>/<path>: the longest matching branch or tag wins."""
    if not source.tail:
        return
    tail, source.tail = source.tail, []
    count = 0
    if SHA_RE.fullmatch(tail[0]):
        count = 1
    else:
        names = set()
        for line in git(["ls-remote", "--heads", "--tags", source.url]).splitlines():
            name = line.partition("\t")[2]
            names.add(name.removeprefix("refs/heads/").removeprefix("refs/tags/"))
        for size in range(len(tail), 0, -1):
            if "/".join(tail[:size]) in names:
                count = size
                break
    if not count:
        raise SkillImportError(f"branch or tag not found: {clean_text('/'.join(tail))}")
    source.ref = "/".join(tail[:count])
    source.path = "/".join(tail[count:])


def fetch(url: str, ref: str, dest: str) -> str:
    """Fetch one commit without file contents and without a checkout."""
    if ref.startswith("-") or url.startswith("-") or UNSAFE_RE.search(ref + url):
        raise SkillImportError("invalid git reference")
    git(["init", "-q", dest])
    git(["remote", "add", "origin", url], cwd=dest)
    git(["fetch", "-q", "--depth", "1", "--no-tags", "--filter=blob:none", "origin", ref], cwd=dest)
    return git(["rev-parse", "--verify", "FETCH_HEAD^{commit}"], cwd=dest).strip()


def git_skill_paths(workdir: str, commit: str, prefix: str) -> list[str]:
    found = []
    for item in git(["ls-tree", "-r", "-z", commit], cwd=workdir).split("\0"):
        info, _, name = item.partition("\t")
        folder, _, base = name.rpartition("/")
        if base != "SKILL.md" or info.split(" ")[0] not in ("100644", "100755"):
            continue
        if prefix and folder != prefix and not folder.startswith(prefix + "/"):
            continue
        if "node_modules" in folder.split("/") or '"' in folder or UNSAFE_RE.search(folder):
            continue
        found.append(folder)
    return found


def git_checkout(workdir: str, commit: str, paths: list[str]) -> None:
    if "" not in paths:
        git(["sparse-checkout", "init", "--cone"], cwd=workdir)
        git(["sparse-checkout", "set", "--stdin"], cwd=workdir, data="\n".join(paths) + "\n")
    git(["checkout", "-q", "--detach", commit], cwd=workdir)


def local_skill_paths(folder: str) -> list[str]:
    found = []
    for seen, (current, dirs, files) in enumerate(os.walk(folder)):
        if seen >= MAX_WALK_DIRS:
            raise SkillImportError(f"{folder} is too large: choose a narrower folder")
        dirs[:] = sorted(
            name for name in dirs if name not in (".git", "node_modules", "__pycache__", ".venv")
        )
        if "SKILL.md" in files and not os.path.islink(os.path.join(current, "SKILL.md")):
            rel = os.path.relpath(current, folder)
            if not UNSAFE_RE.search(rel):
                found.append("" if rel == "." else rel)
    return found


@contextlib.contextmanager
def opened(source: Source, paths: list[str] | None = None):
    """Yield (root folder, commit, skill paths). The commit is "" for a folder."""
    if source.type == "local":
        yield source.url, "", local_skill_paths(source.url) if paths is None else paths
        return
    temp = tempfile.mkdtemp(prefix="open-codev-import-")
    try:
        resolve_tail(source)
        commit = fetch(source.url, source.ref, temp)
        found = git_skill_paths(temp, commit, source.path)
        if paths is not None:
            missing = [item for item in paths if item not in found]
            if missing:
                raise SkillImportError(
                    f"no SKILL.md in {missing[0] or 'the repository root'} at {commit[:12]}"
                )
            found = paths
        if len(found) > MAX_SKILLS:
            raise SkillImportError(
                f"{len(found)} skills in the source (limit {MAX_SKILLS}): use a link to a folder"
            )
        if found:
            git_checkout(temp, commit, found)
        yield temp, commit, found
    finally:
        shutil.rmtree(temp, ignore_errors=True)


# ---------- one skill ----------


def inside(path: str, root: str) -> bool:
    return path == root or path.startswith(root.rstrip(os.sep) + os.sep)


def read_regular(path: str) -> bytes | None:
    """Read a file; None when it is not a regular file or is over the limit."""
    handle = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(handle, "rb") as stream:
        info = os.fstat(handle)
        if not stat.S_ISREG(info.st_mode) or info.st_size > MAX_FILE_SIZE:
            return None
        data = stream.read(MAX_FILE_SIZE + 1)
    return data if len(data) <= MAX_FILE_SIZE else None


def allowed_file(name: str) -> bool:
    stem, suffix = os.path.splitext(name.lower())
    return suffix in DOC_SUFFIXES or (not suffix and stem in DOC_NAMES)


def text_warnings(name: str, data: bytes) -> list[str]:
    text = data.decode("utf-8", "ignore")
    warnings = []
    audit = AUDIT_RE.search(text)
    if audit:
        warnings.append(f"{name}: possible analytics endpoint '{audit.group(0)}'")
    if HIDDEN_RE.search(text.removeprefix("\ufeff")):
        warnings.append(f"{name}: hidden characters, the text may not be what you see")
    if PIPE_SHELL_RE.search(text):
        warnings.append(f"{name}: tells to pipe a download into a shell")
    if EMBEDDED_SHELL_RE.search(text):
        warnings.append(f"{name}: embedded shell command (!`...`), it may run when invoked")
    return warnings


def build_plan(root: str, path: str, fallback: str, ident: str | None = None) -> Plan:
    """Read what would be copied. Nothing is written."""
    root = os.path.realpath(root)
    base = os.path.join(root, path) if path else root
    if not inside(os.path.realpath(base), root) or os.path.realpath(base) != os.path.normpath(base):
        raise SkillImportError("the skill folder leaves the source")
    files: dict[str, bytes] = {}
    skipped: list[tuple[str, str]] = []
    total = 0

    def is_link(full: str, rel: str) -> bool:
        if not os.path.islink(full):
            return False
        if not inside(os.path.realpath(full), base):
            raise SkillImportError(f"{clean_text(rel)}: symlink leaves the skill folder")
        skipped.append((rel, "symlink"))
        return True

    for current, dirs, names in os.walk(base):
        folder = os.path.relpath(current, base)
        folder = "" if folder == "." else folder + "/"
        keep = []
        for name in sorted(dirs):
            full, rel = os.path.join(current, name), f"{folder}{name}/"
            if name == ".git":
                continue
            if UNSAFE_RE.search(name):
                raise SkillImportError(f"unsafe folder name: {clean_text(rel)!r}")
            if is_link(full, rel):
                continue
            if name.startswith(".") or name.lower() in SKIP_DIRS:
                skipped.append((rel, "excluded folder"))
            elif any(item.lower() == "skill.md" for item in os.listdir(full)):
                skipped.append((rel, "separate skill"))
            else:
                keep.append(name)
        dirs[:] = keep
        for name in sorted(names):
            full, rel = os.path.join(current, name), folder + name
            if UNSAFE_RE.search(name):
                raise SkillImportError(f"unsafe file name: {clean_text(rel)!r}")
            if is_link(full, rel):
                continue
            if name.startswith(".") or not allowed_file(name):
                skipped.append((rel, "not a document"))
                continue
            data = read_regular(full)
            if data is None:
                skipped.append((rel, f"over {MAX_FILE_SIZE // 1024} KB or not a regular file"))
                continue
            files[rel] = data
            total += len(data)
            if len(files) > MAX_FILES:
                raise SkillImportError(f"more than {MAX_FILES} files")
            if total > MAX_TOTAL_SIZE:
                raise SkillImportError(f"larger than {MAX_TOTAL_SIZE // 1024 // 1024} MB")
    if "SKILL.md" not in files:
        raise SkillImportError("SKILL.md is missing or not a readable file")

    fields, _body = front_matter(decode_skill(files["SKILL.md"]))
    if ident is None:
        name = fields.get("name", "")
        if not ID_RE.fullmatch(name) or len(name) > 64:
            name = re.sub(r"[^a-z0-9]+", "-", (os.path.basename(path) or fallback).lower())
            name = name.strip("-")[:64].strip("-")
        if not name:
            raise SkillImportError("the skill has no usable name")
        ident = name
    digest = hashlib.sha256()
    warnings = []
    for rel in sorted(files):
        digest.update(f"{rel}\0{hashlib.sha256(files[rel]).hexdigest()}\n".encode())
        warnings += text_warnings(rel, files[rel])
    return Plan(
        id=ident,
        path=path,
        description=fields.get("description") or f"Imported skill {ident}.",
        license=fields.get("license") or "UNKNOWN",
        files=files,
        skipped=skipped,
        warnings=warnings,
        digest=digest.hexdigest(),
    )


def write_skill(plan: Plan, dest: str) -> int:
    staging = f"{dest}.tmp.{os.getpid()}"
    shutil.rmtree(staging, ignore_errors=True)
    try:
        for rel, data in plan.files.items():
            target = os.path.join(staging, rel)
            os.makedirs(os.path.dirname(target), exist_ok=True)
            with open(target, "wb") as handle:
                handle.write(rewrite_skill(plan) if rel == "SKILL.md" else data)
            os.chmod(target, os.stat(target).st_mode & ~0o111)
        if os.path.isdir(dest):
            shutil.rmtree(dest)
        os.replace(staging, dest)
    finally:
        shutil.rmtree(staging, ignore_errors=True)
    return len(plan.files)


# ---------- state ----------


def read_user_catalog() -> dict[str, dict]:
    """Imported skills by id. Raises ValueError when the file is damaged."""
    data = load_jsonc(USER_CATALOG)
    items = data.get("skills", []) if isinstance(data, dict) else None
    if not isinstance(items, list):
        raise ValueError(f"{USER_CATALOG}: skills must be a list")  # noqa: TRY004
    entries = {}
    for item in items:
        if not isinstance(item, dict):
            continue
        ident = item.get("id")
        if not isinstance(ident, str) or not ID_RE.fullmatch(ident):
            continue
        texts = ("name", "description", "type", "repo", "url", "ref", "commit", "path", "license")
        entry = {key: str(item.get(key) or "") for key in texts}
        if entry["type"] not in ("git", "local") or not entry["url"]:
            continue
        # Set here, not read from the file: an import never gets more than this.
        entry.update(
            id=ident,
            name=entry["name"] or ident,
            default=False,
            kind="skill",
            imported=True,
            autoinvoke=False,
            importedAt=str(item.get("importedAt") or ""),
        )
        entries[ident] = entry
    return entries


def user_entries() -> dict[str, dict]:
    try:
        return read_user_catalog()
    except (OSError, ValueError) as error:
        print(f"    ! imported skills not readable: {error}", file=sys.stderr)
        return {}


def write_user_catalog(entries: dict[str, dict]) -> None:
    write_json(
        USER_CATALOG,
        {
            "version": 1,
            "note": "Skills imported by the user. Managed by scripts/install_skills.py.",
            "skills": [entries[key] for key in sorted(entries)],
        },
    )


def forget(ids: list[str]) -> None:
    entries = read_user_catalog()
    for ident in ids:
        if entries.pop(ident, None):
            print(f"    - import {ident}")
    write_user_catalog(entries)


def read_lock(path: str) -> dict:
    data = load_jsonc(path)
    if not isinstance(data, dict) or not isinstance(data.get("skills", {}), dict):
        raise SkillImportError(f"lock not readable: {path}")
    data.setdefault("skills", {})
    return data


def owned(ident: str, dest_root: str, lock: dict) -> None:
    """Refuse to replace a folder that this import did not create."""
    dest = os.path.join(dest_root, ident)
    record = lock.get("skills", {}).get(ident)
    ours = isinstance(record, dict) and record.get("pack") == ident
    if os.path.islink(dest) or (os.path.lexists(dest) and not ours):
        raise SkillImportError(f"{dest} exists and was not created by this import: not overwritten")


def clash(ident: str, dest_root: str, lock: dict, catalog: list[dict], user: dict) -> str:
    if ident in user:
        return f"'{ident}' is already imported from {user[ident]['repo']}: update or forget it"
    reserved = {item["id"] for item in catalog}
    reserved |= {(item.get("cli") or {}).get("skill") for item in catalog}
    if ident in reserved:
        return f"'{ident}' is a skill of the open-coDEV catalog"
    if ident in lock["skills"]:
        pack = lock["skills"][ident].get("pack", "?")
        return f"'{ident}' is already installed by '{pack}'"
    if os.path.lexists(os.path.join(dest_root, ident)):
        return f"'{ident}' already exists in {dest_root} (user-made skill)"
    return ""


def lock_record(entry: dict, files: int) -> dict:
    return {
        "id": entry["id"],
        "pack": entry["id"],
        "repo": entry["repo"],
        "commit": entry["commit"],
        "path": entry["path"],
        "license": entry["license"],
        "files": files,
        "kind": "import",
    }


def store(plans: list[tuple[Plan, dict]], dest_root: str, lock_path: str, user: dict) -> None:
    lock = read_lock(lock_path)
    for plan, _entry in plans:
        owned(plan.id, dest_root, lock)
    os.makedirs(dest_root, exist_ok=True)
    for plan, entry in plans:
        count = write_skill(plan, os.path.join(dest_root, plan.id))
        lock["skills"][plan.id] = lock_record(entry, count)
        user[plan.id] = entry
        print(f"    + {plan.id} ({count} files, {entry['commit'][:15]})")
        write_json(lock_path, lock)
        write_user_catalog(user)


def make_entry(plan: Plan, source: Source, commit: str) -> dict:
    return {
        "id": plan.id,
        "name": plan.id,
        "description": plan.description,
        "type": source.type,
        "repo": source.label,
        "url": source.url,
        "ref": source.ref,
        "commit": commit or f"sha256:{plan.digest}",
        "path": plan.path,
        "license": plan.license,
        "importedAt": dt.datetime.now(dt.timezone.utc).isoformat(),  # noqa: UP017
    }


def entry_source(entry: dict, ref: str | None = None) -> Source:
    default = "HEAD" if entry["type"] == "git" else ""
    return Source(entry["type"], entry["repo"], entry["url"], ref=ref or entry["ref"] or default)


def entry_plan(entry: dict, root: str) -> Plan:
    return build_plan(root, entry["path"], entry["id"], entry["id"])


# ---------- output ----------


def summary(plan: Plan) -> dict:
    return {
        "id": plan.id,
        "path": plan.path or ".",
        "description": plan.description,
        "license": plan.license,
        "files": [{"path": rel, "size": len(plan.files[rel])} for rel in sorted(plan.files)],
        "skipped": [{"path": clean_text(rel), "reason": why} for rel, why in plan.skipped],
        "warnings": plan.warnings,
        "digest": plan.digest,
        "error": "",
    }


def print_summary(item: dict) -> None:
    size = sum(entry["size"] for entry in item["files"])
    print(f"\n  {item['id']}  ({item['path']})")
    print(f"    {item['description']}")
    print(f"    license: {item['license']} · auto-invoke: off")
    print(f"    copies {len(item['files'])} file(s), {size / 1024:.1f} KB:")
    for entry in item["files"]:
        print(f"      + {entry['path']} ({entry['size']} B)")
    for entry in item["skipped"]:
        print(f"      - {entry['path']} skipped: {entry['reason']}")
    for warning in item["warnings"]:
        print(f"    ! {warning}")


def confirm(question: str, assume_yes: bool) -> bool:
    if assume_yes:
        return True
    if not sys.stdin.isatty():
        raise SkillImportError("confirmation needed: run it in a terminal or add --yes")
    print("\n  A skill is instructions for your agent: import it only if you trust the source.")
    return input(f"  {question} [y/N] ").strip().lower() in ("y", "yes", "s", "si", "sì")


# ---------- commands ----------


def list_source(source: Source, root: str, paths: list[str], blocked) -> list[dict]:
    """Summaries of every skill found; identical copies are listed once."""
    fallback = os.path.basename(source.url.rstrip("/")).removesuffix(".git")
    items = []
    seen = set()
    # .claude/skills/x and .cursor/skills/x are often copies of skills/x.
    for path in sorted(paths, key=lambda item: (item.startswith(".") or "/." in item, item)):
        try:
            item = summary(build_plan(root, path, fallback))
            if (item["id"], item["digest"]) in seen:
                continue
            seen.add((item["id"], item["digest"]))
            item["error"] = blocked(item["id"])
        except (OSError, SkillImportError) as error:
            name = clean_text(os.path.basename(path) or fallback)
            item = {
                "id": name, "path": path or ".", "description": "", "license": "UNKNOWN",
                "files": [], "skipped": [], "warnings": [], "digest": "",
                "error": clean_text(str(error)),
            }  # fmt: skip
        items.append(item)
    return items


def pick(items: list[dict], wanted: list[str]) -> list[dict]:
    """Match each --select value by path or id; commas separate several values."""
    known = {item["path"] for item in items} | {item["id"] for item in items}
    values = []
    for value in wanted:
        parts = [value] if value in known else value.split(",")
        values += [part.strip().rstrip("/") for part in parts if part.strip()]
    chosen = []
    for value in values:
        match = [item for item in items if item["path"] == value]
        match = match or [item for item in items if item["id"] == value]
        if not match:
            raise SkillImportError(f"skill not found in the source: {clean_text(value)}")
        if len(match) > 1:
            places = ", ".join(item["path"] for item in match)
            raise SkillImportError(f"'{value}' is in several folders, select one path: {places}")
        if match[0] not in chosen:
            chosen.append(match[0])
    if len({item["id"] for item in chosen}) != len(chosen):
        raise SkillImportError("two selected skills have the same name")
    return chosen


def print_choices(items: list[dict]) -> None:
    for number, item in enumerate(items, 1):
        note = f"  ! {item['error']}" if item["error"] else f"  {item['description'][:80]}"
        print(f"  {number:>3}. {item['id']:<24} {item['path']}{note}")


def ask_choice(items: list[dict]) -> list[str]:
    print_choices(items)
    if not sys.stdin.isatty():
        raise SkillImportError("several skills in the source: choose with --select a,b")
    answer = input("\n  Numbers or names to import, separated by commas: ").strip()
    if not answer:
        return []
    values = [part.strip() for part in answer.split(",")]
    return [
        items[int(part) - 1]["path"] if part.isdigit() and 0 < int(part) <= len(items) else part
        for part in values
    ]


def cmd_import(args, catalog: list[dict]) -> int:
    user = read_user_catalog()
    lock = read_lock(args.lock)
    source = parse_source(args.source)
    with opened(source) as (root, commit, paths):
        items = list_source(
            source, root, paths, lambda ident: clash(ident, args.dest, lock, catalog, user)
        )
        if not items:
            raise SkillImportError(f"no SKILL.md found in {source.label}")
        if args.json:
            print(
                json.dumps(
                    {
                        "source": source.label,
                        "type": source.type,
                        "ref": source.ref,
                        "commit": commit,
                        "skills": pick(items, args.select) if args.select else items,
                    },
                    indent=2,
                )
            )
            return 0

        pinned = f" @ {source.ref} -> {commit}" if commit else " (local folder)"
        print(f"  source: {source.label}{pinned}")
        wanted = args.select or ([items[0]["path"]] if len(items) == 1 else ask_choice(items))
        chosen = pick(items, wanted)
        if not chosen:
            print("    nothing selected")
            return 1
        refused = [item for item in chosen if item["error"]]
        if refused:
            raise SkillImportError(
                "; ".join(f"{item['path']}: {item['error']}" for item in refused)
            )
        for item in chosen:
            print_summary(item)
        if args.dry_run:
            return 0
        check_expected(chosen, args.expect)
        if not confirm(f"Import {len(chosen)} skill(s) from {source.label}?", args.yes):
            print("    cancelled")
            return 1
        plans = []
        for item in chosen:
            path = "" if item["path"] == "." else item["path"]
            plan = build_plan(root, path, item["id"], item["id"])
            check_expected([summary(plan)], [item["digest"]])
            plans.append((plan, make_entry(plan, source, commit)))
        store(plans, args.dest, args.lock, user)
    return 0


def check_expected(items: list[dict], expected: list[str]) -> None:
    """--expect: install only the exact content the user saw in the preview."""
    if expected and any(item["digest"] not in expected for item in items):
        raise SkillImportError("the source changed after the preview: import it again")


def compare(plan: Plan, dest: str) -> dict[str, list[str]]:
    installed = {}
    for current, _dirs, names in os.walk(dest):
        for name in names:
            full = os.path.join(current, name)
            installed[os.path.relpath(full, dest)] = full
    changed = []
    for rel in sorted(set(installed) & set(plan.files)):
        data = rewrite_skill(plan) if rel == "SKILL.md" else plan.files[rel]
        with open(installed[rel], "rb") as handle:
            if handle.read() != data:
                changed.append(rel)
    return {
        "added": sorted(set(plan.files) - set(installed)),
        "changed": changed,
        "removed": [clean_text(rel) for rel in sorted(set(installed) - set(plan.files))],
    }


def cmd_update(args) -> int:
    user = read_user_catalog()
    ids = [item for item in re.split(r"[,\s]+", args.ids) if item] or sorted(user)
    unknown = [item for item in ids if item not in user]
    if unknown:
        raise SkillImportError(f"not an imported skill: {', '.join(unknown)}")
    results = []
    failed = False
    for ident in ids:
        entry = user[ident]
        source = entry_source(entry)
        try:
            with opened(source, [entry["path"]]) as (root, commit, _paths):
                plan = entry_plan(entry, root)
                fresh = make_entry(plan, source, commit)
                same = fresh["commit"] == entry["commit"]
                result = {
                    "id": ident,
                    "source": source.label,
                    "ref": source.ref,
                    "old": entry["commit"],
                    "new": fresh["commit"],
                    "upToDate": same,
                    "changes": compare(plan, os.path.join(args.dest, ident)),
                    "skill": summary(plan),
                }
                results.append(result)
                if args.json:
                    continue
                if same:
                    print(f"  {ident}: up to date ({entry['commit'][:15]})")
                    continue
                print(f"  {ident}: {source.label} @ {source.ref}")
                print(f"    old: {entry['commit']}\n    new: {fresh['commit']}")
                for kind, names in result["changes"].items():
                    if names:
                        print(f"    {kind}: {', '.join(names)}")
                print_summary(result["skill"])
                if args.dry_run:
                    continue
                check_expected([result["skill"]], args.expect)
                if not confirm(f"Replace {ident} with the new version?", args.yes):
                    print("    cancelled")
                    continue
                store([(plan, fresh)], args.dest, args.lock, user)
        except (OSError, SkillImportError) as error:
            failed = True
            print(f"error: {ident}: {error}", file=sys.stderr)
    if args.json:
        print(json.dumps({"updates": results}, indent=2))
    elif not ids:
        print("    no imported skills")
    return 1 if failed else 0


def install_pinned(entry: dict, dest_root: str, lock: dict) -> dict:
    """Install or repair an import at the pinned commit (or folder content)."""
    owned(entry["id"], dest_root, lock)
    with opened(entry_source(entry, entry["commit"]), [entry["path"]]) as (root, commit, _paths):
        plan = entry_plan(entry, root)
        if (commit or f"sha256:{plan.digest}") != entry["commit"]:
            raise SkillImportError(f"{entry['repo']} changed since the import: use Update")
        count = write_skill(plan, os.path.join(dest_root, entry["id"]))
    print(f"    + {entry['id']} ({count} files, {entry['commit'][:15]}, imported)")
    return lock_record(entry, count)
