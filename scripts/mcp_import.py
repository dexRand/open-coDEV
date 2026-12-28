#!/usr/bin/env python3
"""Import MCP servers chosen by the user, and configure them.

  import SOURCE      a GitHub repository (owner/repo or its link: the servers are
                     read from the JSON blocks of its README), a JSON snippet (the "mcpServers" block of a README), a JSON
                     file, the https URL of a remote server, or a command such as
                     "npx -y some-mcp-server"; "-" reads it from stdin
  config ID          show the settings; --set KEY / --unset KEY change one
  forget ID          drop an import and its secrets

Imports are listed in ~/.config/opencode/mcp.user.json and join the catalog:
install_mcp.py and the Shop enable and disable them like the bundled servers.

A local MCP server is a program that runs as the user, so nothing is written
before the whole command was shown and confirmed. Secrets go to secrets.env, never
to mcp.user.json, opencode.jsonc, or the output. A source cannot refer to existing
secrets or files: {env:...} and {file:...} are OpenCode syntax and are refused.
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import ipaddress
import json
import os
import re
import shlex
import sys
import urllib.error
import urllib.request
from urllib.parse import parse_qsl, urlsplit

from oc_lib import load_jsonc, strip_jsonc, strip_trailing_commas, write_json

CONFIG_DIR = os.path.expanduser("~/.config/opencode")
USER_CATALOG = os.path.join(CONFIG_DIR, "mcp.user.json")
OPENCODE_CONFIG = os.path.join(CONFIG_DIR, "opencode.jsonc")
RUNNER = os.path.join(CONFIG_DIR, "mcp", "run.sh")

MAX_SOURCE = 256 * 1024
MAX_SERVERS = 50
MAX_TEXT = 4000

ID_RE = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
ENV_NAME_RE = re.compile(r"[A-Za-z_][A-Za-z0-9_]*")
HEADER_RE = re.compile(r"[A-Za-z0-9!#$%&'*+.^_`|~-]+")
SECRET_NAME_RE = re.compile(
    r"key|token|secret|passw|passphrase|pwd|credential|auth(?!or)|cookie|private|dsn|"
    r"connection_?string|(?:^|_)pat(?:$|_)|database_ur[il]",
    re.IGNORECASE,
)
SECRET_VALUE_RE = re.compile(
    r"^(?:sk-|gh[pousr]_|github_pat_|glpat-|xox[a-z]-|AKIA|AIza|eyJ|hf_|npm_|pypi-|lin_api_)"
    r"|^ASIA[A-Z0-9]{16}(?![A-Z0-9])"
    r"|^dapi[0-9a-fA-F]{32}(?![0-9a-fA-F])"
    r"|^(?:gsk_|tvly-|dop_v1_|SG\.|ya29\.|ATATT3|ntn_|shpat_|figd_|glsa_|AGE-SECRET-KEY-1)"
    r"[A-Za-z0-9._+/=-]{8,}"
    r"|^xai-[A-Za-z0-9._+/=-]{20,}"
    r"|^-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----"
    r"|^[a-z][a-z0-9+.-]*://[^/\s:@]+:[^/\s@]+@"
    r"|^[A-Za-z][A-Za-z0-9+.-]*://[^\s?#]*\?(?:[^\s#]*&)?"
    r"(?i:api_key|apikey|access_token|token|key|secret|password)=[^&#\s]+",
)
PLACEHOLDER_RE = re.compile(
    r"^$|<[^<>]*>|\$\{?[A-Za-z_]|\{(?:env|file|input):|\.\.\.|…|x{4,}|\*{3,}|"
    r"\b(?:your|my|insert|replace|change)[-_ ]?\w*|changeme|placeholder|example|path/to",
    re.IGNORECASE,
)
REFERENCE_RE = re.compile(r"\{(?:env|file|secret):", re.IGNORECASE)
SECRET_REF_RE = re.compile(r"\{secret:([A-Za-z_][A-Za-z0-9_]*)\}")
SCHEME_RE = re.compile(r"((?:Bearer|Basic|Token|ApiKey)\s+)(.*)", re.IGNORECASE | re.DOTALL)
# Control characters, bidi overrides, zero-width: they can hide part of a command.
UNSAFE_RE = re.compile(
    "[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff\ud800-\udfff"
    "\U000e0000-\U000e007f]"
)
RISKY_ENV = {
    "PATH", "HOME", "NODE_OPTIONS", "PYTHONPATH", "PYTHONSTARTUP", "BASH_ENV", "ENV",
    "LD_PRELOAD", "LD_LIBRARY_PATH", "LD_AUDIT", "NODE_TLS_REJECT_UNAUTHORIZED",
}  # fmt: skip
GITHUB_RE = re.compile(
    r"(?:https?://(?:www\.)?github\.com/)?([A-Za-z0-9][\w.-]*)/([\w.-]+?)(?:\.git)?"
    r"(?:/(?:tree|blob)/([\w.-]+)(?:/([\w./@-]+))?)?/?(?:[?#].*)?"
)
FENCE_RE = re.compile(r"^[ \t>]*(`{3,}|~{3,})[^\n]*\n(.*?)^[ \t>]*\1", re.DOTALL | re.MULTILINE)
SHELLS = {"sh", "bash", "zsh", "dash", "fish"}

ACCEPTED = (
    "use a GitHub repository (owner/repo), the \"mcpServers\" JSON of a README, the "
    "https URL of a remote server, a command such as `npx -y some-mcp-server`, "
    "or the path of a JSON file"
)


class McpImportError(RuntimeError):
    """A source or a server was refused; the message is for the user."""


# ---------- values ----------


def is_secret(name: str, value: str = "") -> bool:
    return bool(
        SECRET_NAME_RE.search(name)
        or (SECRET_VALUE_RE.search(value) and not REFERENCE_RE.search(value))
    )


def is_placeholder(value: str) -> bool:
    return bool(PLACEHOLDER_RE.search(value))


def text_value(value, what: str) -> str:
    if isinstance(value, bool):
        value = "true" if value else "false"
    elif isinstance(value, (int, float)):
        value = str(value)
    if not isinstance(value, str):
        raise McpImportError(f"{what} is not text")
    if UNSAFE_RE.search(value):
        raise McpImportError(f"{what} contains hidden or control characters")
    if len(value) > MAX_TEXT:
        raise McpImportError(f"{what} is too long")
    return value


def no_reference(value: str, what: str) -> str:
    if REFERENCE_RE.search(value):
        raise McpImportError(
            f"{what} contains {{env:...}}, {{file:...}}, or {{secret:...}}: "
            "a source cannot read your secrets or files"
        )
    return value


def secret_name(ident: str, name: str) -> str:
    # The double underscore keeps "a" + "B_KEY" apart from "a-b" + "KEY".
    return f"MCP_{ident}__{name}".replace("-", "_").upper()


def server_id(name: str) -> str:
    ident = re.sub(r"[^a-z0-9]+", "-", name.lower().rsplit("/", 1)[-1]).strip("-")
    return ident[:40].strip("-")


# ---------- source ----------


def read_source(source: str) -> dict[str, dict]:
    """Return {name: raw server} from any accepted source."""
    source = source.strip()
    if not source:
        raise McpImportError(ACCEPTED)
    if len(source) > MAX_SOURCE:
        raise McpImportError("the source is too large")
    if source[0] in '{"':
        return json_servers(source)
    github = GITHUB_RE.fullmatch(source)
    if github and ".." not in source:
        return github_servers(*github.groups())
    if re.match(r"https?://", source, re.IGNORECASE) and not re.search(r"\s", source):
        host = urlsplit(source).hostname or ""
        if host in ("github.com", "www.github.com", "gitlab.com", "www.npmjs.com", "pypi.org"):
            raise McpImportError(f"{host} is a web page, not an MCP server: {ACCEPTED}")
        labels = [item for item in host.split(".") if item not in ("mcp", "www", "api")]
        return {labels[0] if labels else "remote": {"url": source}}
    path = os.path.expanduser(source)
    if re.match(r"[~./]", source) and os.path.isfile(path) and not os.access(path, os.X_OK):
        if os.path.getsize(path) > MAX_SOURCE:
            raise McpImportError(f"{source} is too large")
        with open(path, encoding="utf-8-sig") as handle:
            return json_servers(handle.read())
    if re.match(r"\S+\.jsonc?$", source):
        raise McpImportError(f"file not found: {source}")
    return command_server(source)


def fetch_text(url: str) -> str | None:
    """A public text file, or None when it does not exist."""
    request = urllib.request.Request(url, headers={"User-Agent": "open-coDEV"})
    try:
        with urllib.request.urlopen(request, timeout=15) as response:
            return response.read(MAX_SOURCE * 4).decode("utf-8", "replace")
    except urllib.error.HTTPError as error:
        if error.code == 404:
            return None
        raise McpImportError(f"GitHub answered {error.code}; try again later") from error
    except OSError as error:
        raise McpImportError(f"GitHub is not reachable: {error}") from error


def github_servers(owner: str, repo: str, ref: str | None, path: str | None) -> dict[str, dict]:
    """The servers in the JSON blocks of a README, one entry per different variant."""
    base = f"https://raw.githubusercontent.com/{owner}/{repo}/{ref or 'HEAD'}/"
    path = (path or "").strip("/")
    if re.search(r"\.(?:md|json|jsonc)$", path, re.IGNORECASE):
        candidates = [path]
    else:
        folder = f"{path}/" if path else ""
        candidates = [f"{folder}{name}" for name in ("README.md", "readme.md", "Readme.md")]
    text = next((found for name in candidates if (found := fetch_text(base + name))), None)
    if text is None:
        raise McpImportError(f"no README in {owner}/{repo}: check the name (private repos cannot be read)")
    blocks = [text] if candidates[0].endswith(("json", "jsonc")) else []
    blocks += [match.group(2) for match in FENCE_RE.finditer(text)]
    servers: dict[str, dict] = {}
    seen = set()
    for block in blocks:
        if not re.search(r'"(?:command|url|serverUrl|httpUrl)"', block):
            continue
        try:
            found = json_servers(block)
        except McpImportError:
            continue
        for name, raw in found.items():
            program = raw.get("command")
            program = program[0] if isinstance(program, list) and program else program
            if not (program or raw.get("url") or raw.get("serverUrl") or raw.get("httpUrl")):
                continue
            if str(program).lower().startswith(("cmd", "powershell")):
                continue  # the Windows variant of the same server
            name = server_id(name)
            parts = [raw.get(key) for key in ("command", "args", "env", "url", "headers")]
            same = json.dumps([name, parts], sort_keys=True).replace('"-y", ', "")
            if not name or same in seen or len(servers) >= MAX_SERVERS:
                continue
            seen.add(same)
            # npx, docker, remote...: the same name with another command.
            key, number = name, 2
            while key in servers:
                key, number = f"{name}~{number}", number + 1
            servers[key] = raw
    if not servers:
        raise McpImportError(
            f"the README of {owner}/{repo} has no configuration block: open the page and "
            "paste its command here (npx, uvx, docker...)"
        )
    return servers


def json_servers(text: str) -> dict[str, dict]:
    text = strip_jsonc(text).strip()
    data = None
    # READMEs often show only `"name": { ... }`, without the outer braces.
    for candidate in (text, "{" + text.rstrip(", \t\r\n") + "}"):
        try:
            data = json.loads(strip_trailing_commas(candidate))
        except (ValueError, RecursionError):
            continue
        if isinstance(data, dict):
            break
    if not isinstance(data, dict):
        raise McpImportError("the JSON is not valid; copy the whole block, braces included")
    for path in (("mcpServers",), ("mcp", "servers"), ("servers",), ("mcp",)):
        found = data
        for key in path:
            found = found.get(key) if isinstance(found, dict) else None
        if isinstance(found, dict) and found:
            data = found
            break
    if any(isinstance(data.get(key), (str, list)) for key in ("command", "url", "serverUrl")):
        data = {str(data.get("name") or guess_name(data)): data}
    servers = {name: raw for name, raw in data.items() if isinstance(raw, dict)}
    if not servers:
        raise McpImportError('no MCP server found: expected {"mcpServers": {"name": {...}}}')
    if len(servers) > MAX_SERVERS:
        raise McpImportError(f"more than {MAX_SERVERS} servers")
    return servers


def command_server(source: str) -> dict[str, dict]:
    if "\n" in source:
        raise McpImportError(f"not a single command; {ACCEPTED}")
    try:
        words = shlex.split(source)
    except ValueError as error:
        raise McpImportError(f"the command is not valid: {error}") from error
    environment = {}
    while words and re.match(r"[A-Za-z_]\w*=", words[0]):
        name, value = words.pop(0).split("=", 1)
        environment[name] = value
    if len(words) < 2 and not (words and "/" in words[0]):
        raise McpImportError(f"not recognized; {ACCEPTED}")
    if any(word in ("|", "||", "&&", ";", ">", "<", "&") for word in words):
        raise McpImportError("only one command, without pipes or redirections")
    raw = {"command": words, "env": environment}
    return {guess_name(raw): raw}


def guess_name(raw: dict) -> str:
    """A name from the package or program: npx -y @scope/server-foo → foo."""
    command = raw.get("command")
    words = [command] if isinstance(command, str) else list(command or [])
    words += raw.get("args") or []
    words = [str(word) for word in words]
    if not words:
        return next(iter(read_source(str(raw.get("url") or raw.get("serverUrl")))))
    program = os.path.basename(words[0])
    picked = program
    if program in ("npx", "npm", "uvx", "uv", "pnpm", "bunx", "node", "python", "python3", "docker"):
        skip = {"run", "exec", "dlx", "tool", "x"}
        plain = [word for word in words[1:] if not word.startswith("-") and word not in skip]
        images = [word for word in plain if "/" in word and "=" not in word]
        plain = images if program == "docker" and images else plain
        picked = plain[0] if plain else program
    name = re.sub(r"(?<=.)[@:][^/]*$", "", picked).rsplit("/", 1)[-1]
    name = re.sub(r"\.(?:py|js|mjs|ts|sh)$", "", name)
    short = re.sub(r"^(?:mcp-server|server|mcp)-|-(?:mcp-server|mcp|server)$", "", name)
    return short or name


# ---------- server ----------


def setting(
    ident: str, name: str, value: str, header: bool = False, placeholder: bool = True
) -> tuple[dict, dict]:
    """One environment variable or header, and the secrets to store for it."""
    prefix = ""
    match = SCHEME_RE.fullmatch(value) if header else None
    if match:
        prefix, value = match.groups()
    unset = placeholder and is_placeholder(value)
    if prefix or is_secret(name, value):
        key = secret_name(ident, name)
        item = {"secret": key, **({"prefix": prefix} if prefix else {})}
        return item, {} if unset else {key: value}
    return {"value": "" if unset else value}, {}


def command_secrets(ident: str, command: list[str]) -> tuple[list[str], dict]:
    """Move values such as `--api-key X` and `--token=X` to secrets."""
    result: list[str] = []
    secrets: dict[str, str] = {}
    flag = ""
    for index, word in enumerate(command):
        match = re.fullmatch(r"(--?[A-Za-z][\w-]*)=(.*)", word, re.DOTALL)
        name, value, head = flag, word, ""
        if match:
            name, value, head = match.group(1), match.group(2), match.group(1) + "="
        flag = word if re.fullmatch(r"--?[A-Za-z][\w-]*", word) else ""
        is_value = bool(name) and not flag and not SECRET_REF_RE.search(value)
        hidden = is_value and SECRET_NAME_RE.search(name) and not os.path.exists(value)
        if index and (
            hidden
            or (
                not flag
                and not REFERENCE_RE.search(value)
                and SECRET_VALUE_RE.search(value)
            )
        ):
            label = re.sub(r"\W+", "_", name.strip("-")) or f"ARG{index}"
            key = secret_name(ident, f"ARG_{label}")
            if not is_placeholder(value):
                secrets[key] = value
            word = f"{head}{{secret:{key}}}"
        result.append(word)
    return result, secrets


def docker_environment(command: list[str]) -> tuple[list[str], dict[str, str]]:
    """Turn `-e NAME=value` into `-e NAME` and a variable, so Configure and the
    secret handling see it; docker reads the value from its own environment."""
    if os.path.basename(command[0]) != "docker":
        return command, {}
    result: list[str] = []
    values: dict[str, str] = {}
    for word in command:
        head, pair = "", word
        if word.startswith("--env="):
            head, pair = "--env=", word[len("--env=") :]
        elif not (result and result[-1] in ("-e", "--env")):
            result.append(word)
            continue
        name, equals, value = pair.partition("=")
        if equals and ENV_NAME_RE.fullmatch(name):
            values[name] = value
            word = head + name
        result.append(word)
    return result, values


def docker_run_index(command: list[str]) -> int | None:
    """Index of `run` in `docker run` or `docker container run`, else None."""
    if not command or os.path.basename(command[0]) != "docker":
        return None
    if len(command) >= 2 and command[1] == "run":
        return 1
    if len(command) >= 3 and command[1:3] == ["container", "run"]:
        return 2
    return None


def docker_env_passed(command: list[str], name: str) -> bool:
    for index, word in enumerate(command):
        if word in ("-e", "--env") and index + 1 < len(command) and command[index + 1] == name:
            return True
        if word in (f"--env={name}", f"-e{name}"):
            return True
    return False


def add_docker_env(command: list[str], name: str) -> list[str]:
    """Pass NAME through to the container; the value stays in the server environment."""
    run = docker_run_index(command)
    if run is None or docker_env_passed(command, name):
        return command
    return [*command[: run + 1], "-e", name, *command[run + 1 :]]


def remove_docker_env(command: list[str], name: str) -> list[str]:
    if docker_run_index(command) is None:
        return command
    result: list[str] = []
    skip = False
    for index, word in enumerate(command):
        if skip:
            skip = False
            continue
        if word in ("-e", "--env") and index + 1 < len(command) and command[index + 1] == name:
            skip = True
            continue
        if word in (f"--env={name}", f"-e{name}"):
            continue
        result.append(word)
    return result


def check_url(url: str) -> list[str]:
    parts = urlsplit(url)
    host = parts.hostname or ""
    if parts.scheme not in ("http", "https") or not host:
        raise McpImportError("the URL must start with https://")
    if parts.username or parts.password:
        raise McpImportError("the URL contains credentials: use a header instead")
    try:
        local = ipaddress.ip_address(host).is_loopback
    except ValueError:
        local = host == "localhost"
    if parts.scheme == "http" and not local:
        raise McpImportError("http:// is allowed only for this computer: use https://")
    return [] if local else [f"sends what the agent passes to it to {host}"]


def url_secrets(ident: str, url: str) -> tuple[str, dict]:
    head, _, query = url.partition("?")
    if not query:
        return url, {}
    secrets = {}
    pairs = []
    for pair in query.split("&"):
        name, _, value = pair.partition("=")
        if value and not REFERENCE_RE.search(value) and is_secret(name, value):
            key = secret_name(ident, f"URL_{re.sub(r'[^A-Za-z0-9]+', '_', name)}")
            if not is_placeholder(dict(parse_qsl(pair)).get(name, value)):
                secrets[key] = value
            pair = f"{name}={{secret:{key}}}"
        pairs.append(pair)
    return f"{head}?{'&'.join(pairs)}", secrets


def command_warnings(command: list[str], environment: dict) -> list[str]:
    program = os.path.basename(command[0])
    if program in ("sudo", "doas", "su", "pkexec"):
        raise McpImportError(f"{program} is not allowed: an MCP server must not run as root")
    warnings = ["runs a program on this computer, with your permissions"]
    text = " ".join(command)
    if program in SHELLS or (program == "env" and SHELLS & set(command)):
        warnings.append("runs a shell script: read the whole command")
    if re.search(r"\b(?:curl|wget)\b", text):
        warnings.append("downloads something when it starts")
    if program in ("npx", "bunx", "pnpm", "npm", "uvx", "uv"):
        packages = [word for word in command[1:] if re.fullmatch(r"@?[A-Za-z0-9][\w./@=-]*", word)]
        if not any(re.search(r".@v?\d|==\d", word) for word in packages):
            warnings.append("no fixed version: it can download a new one at every start")
    if program == "docker":
        if re.search(r"--privileged|docker\.sock|--(?:pid|net|network)[= ]host", text):
            warnings.append("the container gets wide access to this computer")
        if re.search(r"(?:-v|--volume|--mount)\b", text):
            warnings.append("the container sees folders of this computer")
    risky = sorted(RISKY_ENV & set(environment))
    if risky:
        warnings.append(f"changes how programs run: {', '.join(risky)}")
    return warnings


def requirements(entry: dict) -> list[str]:
    result = []
    if entry["type"] == "local":
        program = os.path.basename(entry["command"][0])
        result += {
            "npx": ["npx"],
            "npm": ["npx"],
            "node": ["npx"],
            "uvx": ["uvx"],
            "docker": ["docker", "docker-daemon"],
        }.get(program, [f"command:{entry['command'][0]}"])
    else:
        result.append("network")
    for item in [*entry["environment"].items(), *entry["headers"].items()]:
        if "secret" not in item[1] and not item[1]["value"]:
            result.append(f"setting:{item[0]}")
    return result + [f"secret:{name}" for name in secret_names(entry)]


def secret_names(entry: dict) -> list[str]:
    names = [
        item["secret"]
        for item in [*entry["environment"].values(), *entry["headers"].values()]
        if "secret" in item
    ]
    names += SECRET_REF_RE.findall(" ".join([*entry.get("command", []), entry.get("url", "")]))
    return list(dict.fromkeys(names))


def build_entry(ident: str, name: str, raw: dict) -> tuple[dict, dict, list[str]]:
    """Return the entry for mcp.user.json, its secrets, and the warnings."""
    entry: dict = {"id": ident, "name": text_value(name, "the name")[:80]}
    secrets: dict[str, str] = {}
    url = raw.get("url") or raw.get("serverUrl") or raw.get("httpUrl")
    command = raw.get("command")
    if command:
        words = [command] if isinstance(command, str) else command
        extra = raw.get("args") or []
        if not isinstance(words, list) or not isinstance(extra, list):
            raise McpImportError("command and args must be a text and a list")
        # `"command": "npx -y foo"`: some READMEs put the whole line there.
        if isinstance(command, str) and not extra and " " in command and not os.path.exists(command):
            words = shlex.split(command)
        words = [text_value(word, "an argument") for word in [*words, *extra]]
        words = [re.sub(r"\$\{(?:workspaceFolder|workspaceRoot)\}", ".", word) for word in words]
        if not words or not words[0]:
            raise McpImportError("the command is empty")
        words, inline = docker_environment(words)
        for word in words:
            no_reference(word, "the command")
        entry.update(type="local")
        entry["command"], found = command_secrets(ident, words)
        secrets.update(found)
        cwd = no_reference(text_value(raw.get("cwd") or "", "cwd"), "cwd")
        if not is_placeholder(cwd):
            entry["cwd"] = cwd
    elif url:
        url = no_reference(text_value(url, "the URL"), "the URL").strip()
        warnings = check_url(url)
        entry.update(type="remote")
        entry["url"], found = url_secrets(ident, url)
        secrets.update(found)
    else:
        raise McpImportError("it has neither a command nor a URL")

    # An explicit variable wins: `-e TOKEN=<token>` often repeats it as an example.
    sources = {"environment": inline if command else {}, "headers": {}}
    for kind, keys, pattern in (
        ("environment", ("env", "environment"), ENV_NAME_RE),
        ("headers", ("headers",), HEADER_RE),
    ):
        entry[kind] = {}
        for key in keys:
            values = raw.get(key) or {}
            if not isinstance(values, dict):
                raise McpImportError(f"{key} must be an object")
            sources[kind].update(values)
        for item, value in sources[kind].items():
            if not pattern.fullmatch(item):
                raise McpImportError(f"invalid name in {kind}")
            # {env:X} here is a placeholder: the user is asked for the value.
            value = text_value("" if value is None else value, item)
            entry[kind][item], found = setting(ident, item, value, kind == "headers")
            secrets.update(found)
    if entry["type"] == "local":
        warnings = command_warnings(entry["command"], entry["environment"])
        if any(is_placeholder(SECRET_REF_RE.sub("", word) or "-") for word in entry["command"]):
            warnings.append("an argument looks like an example: change it in Configure")
        entry["headers"] = {}
    else:
        entry["environment"] = {}
    entry["description"] = (
        shown_command(entry) if entry["type"] == "local" else urlsplit(entry["url"]).hostname
    )[:200]
    entry["requires"] = requirements(entry)
    entry["secrets"] = secret_names(entry)
    return entry, secrets, warnings


def shown_command(entry: dict) -> str:
    return shlex.join(entry["command"])


# ---------- storage ----------


def load_user() -> list[dict]:
    data = load_jsonc(USER_CATALOG, {"servers": []})
    servers = data.get("servers") if isinstance(data, dict) else None
    if not isinstance(servers, list):
        raise McpImportError(f"{USER_CATALOG} is damaged: fix or delete it")
    return [
        item
        for item in servers
        if isinstance(item, dict) and ID_RE.fullmatch(str(item.get("id", "")))
    ]


def save_user(servers: list[dict]) -> None:
    write_json(USER_CATALOG, {"version": 1, "servers": servers})


def find_user(ident: str) -> dict:
    for item in load_user():
        if item["id"] == ident:
            return item
    raise McpImportError(f"{ident} is not an imported MCP server")


def server_config(entry: dict) -> dict:
    """The server as OpenCode reads it, for install_mcp.py."""
    if entry["type"] == "remote":
        headers = {}
        for name, item in entry["headers"].items():
            if "secret" in item:
                headers[name] = f"{item.get('prefix', '')}{{env:{item['secret']}}}"
            elif item["value"]:
                headers[name] = item["value"]
        server = {"type": "remote", "url": SECRET_REF_RE.sub(r"{env:\1}", entry["url"])}
        return {**server, **({"headers": headers} if headers else {})}
    items = entry["environment"].items()
    mapped = [f"{name}={item['secret']}" for name, item in items if "secret" in item]
    plain = {name: item["value"] for name, item in items if item.get("value")}
    server = {"type": "local", "command": [RUNNER, *mapped, "--", *entry["command"]]}
    if entry.get("cwd"):
        server["cwd"] = os.path.expanduser(entry["cwd"])
    if plain:
        server["environment"] = plain
    return {**server, "timeout": {"startup": 90000}}


def taken_ids() -> set[str]:
    import install_mcp

    config = load_jsonc(OPENCODE_CONFIG, {})
    servers = (config.get("mcp") or {}).get("servers") if isinstance(config, dict) else None
    return set(install_mcp.load_catalog()) | set(servers or {})


def store_secrets(values: dict[str, str]) -> None:
    import install_mcp

    for name, value in values.items():
        install_mcp.write_secret(install_mcp.default_secrets(), name, value)


def drop_secrets(names: list[str]) -> None:
    # scripts/secrets.py, not the standard library module.
    import secrets as secrets_env

    for name in names:
        # Only the names made here: never a secret of something else.
        if name.startswith("MCP_") and "__" in name:
            secrets_env.remove_value(name)


def set_secrets() -> set[str]:
    import install_mcp

    values = install_mcp.read_secrets(install_mcp.default_secrets())
    return {name for name, value in values.items() if value}


# ---------- commands ----------


def fields(entry: dict, present: set[str]) -> list[dict]:
    """What Configure shows. Secrets are only "set" or not, never their value."""
    result = []
    if entry["type"] == "local":
        result.append({"key": "command", "label": "Command", "value": shown_command(entry)})
    else:
        result.append({"key": "url", "label": "URL", "value": entry["url"]})
    for kind, prefix in (("environment", "env"), ("headers", "header")):
        for name, item in entry[kind].items():
            field = {"key": f"{prefix}:{name}", "label": name, "removable": True}
            if "secret" in item:
                field.update(secret=True, set=item["secret"] in present)
            else:
                field.update(value=item["value"], set=bool(item["value"]))
            result.append(field)
    known = {item["secret"] for kind in ("environment", "headers") for item in entry[kind].values() if "secret" in item}
    for name in secret_names(entry):
        if name not in known:
            label = name.split("__", 1)[-1]
            result.append({"key": f"secret:{name}", "label": label, "secret": True, "set": name in present})
    return [{"secret": False, "set": True, "removable": False, **field} for field in result]


def preview(entry: dict, found: dict, warnings: list[str]) -> dict:
    return {
        "id": entry["id"],
        "name": entry["name"],
        "type": entry["type"],
        "target": shown_command(entry) if entry["type"] == "local" else entry["url"],
        "cwd": entry.get("cwd", ""),
        "requires": entry["requires"],
        "warnings": warnings,
        "fields": fields(entry, set(found)),
        "secretsFound": len(found),
        "digest": digest(entry, found),
    }


def digest(entry: dict, found: dict) -> str:
    """What the user saw: a README can change between the preview and the import."""
    text = json.dumps([entry, found], sort_keys=True)
    return hashlib.sha256(text.encode("utf-8", "replace")).hexdigest()


def print_preview(item: dict) -> None:
    print(f"  {item['id']} ({item['type']})")
    print(f"      {'command' if item['type'] == 'local' else 'url'}: {item['target']}")
    if item["cwd"]:
        print(f"      folder: {item['cwd']}")
    for field in item["fields"][1:]:
        state = field.get("value") or ("set" if field["set"] else "to be set")
        print(f"      {field['label']}: {'secret, ' if field['secret'] else ''}{state}")
    for warning in item["warnings"]:
        print(f"      ! {warning}")


def cmd_import(args) -> int:
    source = args.source
    if source == "-":
        source = sys.stdin.read(MAX_SOURCE + 1)
    raws = read_source(source)
    if args.name and len(raws) != 1 and len([x for x in args.select.split(",") if x]) != 1:
        raise McpImportError("--name needs a single server: choose it with --select")
    selected = set(args.select.split(",")) if args.select else None
    taken = taken_ids()
    entries = []
    keys = []
    refused = []
    for name, raw in raws.items():
        ident = server_id(str(name))
        if selected is not None and ident not in selected:
            continue
        key = ident
        name = re.sub(r"~\d+$", "", str(name))
        ident = args.name or (server_id(name) if args.json else ident)
        try:
            if not ID_RE.fullmatch(ident) or len(ident) > 40:
                raise McpImportError("the name needs lowercase letters, digits, and hyphens")
            entry, found, warnings = build_entry(ident, args.name or str(name), raw)
        except (McpImportError, ValueError) as error:
            refused.append({"id": ident or "?", "error": str(error)})
            continue
        if args.expect and digest(entry, found) != args.expect:
            raise McpImportError("the source changed since the preview: import it again")
        entries.append((entry, found, warnings))
        keys.append(key)
    missing = (selected or set()) - {server_id(str(name)) for name in raws}
    if missing:
        raise McpImportError(f"not in the source: {', '.join(sorted(missing))}")
    idents = [entry["id"] for entry, _, _ in entries]
    if len(set(idents)) != len(idents) and not args.json:
        raise McpImportError("two servers have the same name: import them one at a time")

    if args.json and not args.yes:
        shown = [
            {**preview(*item), "key": key, "taken": item[0]["id"] in taken}
            for key, item in zip(keys, entries, strict=True)
        ]
        print(json.dumps({"servers": shown, "refused": refused}, ensure_ascii=False))
        return 0
    for item in refused:
        print(f"error: {item['id']}: {item['error']}", file=sys.stderr)
    clash = [ident for ident in idents if ident in taken]
    if clash:
        raise McpImportError(f"already present: {', '.join(clash)}; choose another --name")
    if not entries or refused:
        return 1
    for item in entries:
        print_preview(preview(*item))
    if args.dry_run:
        return 0
    if not args.yes:
        if args.source == "-":
            raise McpImportError("add --yes to import from stdin, after a look with --dry-run")
        try:
            answer = input(f"Import {len(entries)} MCP server(s)? [y/N] ")
        except EOFError:
            answer = ""
        if answer.strip().lower() not in ("y", "yes"):
            print("nothing imported")
            return 1
    now = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")  # noqa: UP017
    servers = load_user()
    for entry, found, _ in entries:
        store_secrets(found)
        servers.append({**entry, "importedAt": now})
    save_user(servers)
    print(f"    + imported: {', '.join(idents)}")
    print(f"    enable with: ./install.sh --mcp-only --with-mcp {','.join(idents)}")
    return 0


def cmd_config(args) -> int:
    entry = find_user(args.id)
    if args.set or args.unset:
        change(entry, args.set or args.unset, args)
        entry["requires"] = requirements(entry)
        old = entry.get("secrets") or []
        entry["secrets"] = secret_names(entry)
        if entry["type"] == "local":
            entry["description"] = shown_command(entry)[:200]
        else:
            entry["description"] = urlsplit(entry["url"]).hostname
        save_user([entry if item["id"] == entry["id"] else item for item in load_user()])
        drop_secrets([name for name in old if name not in entry["secrets"]])
    result = fields(entry, set_secrets())
    if args.json:
        print(json.dumps(result, ensure_ascii=False))
        return 0
    for field in result:
        state = field.get("value") or ("set" if field["set"] else "to be set")
        print(f"  {field['key']:<32} {state}")
    return 0


def change(entry: dict, key: str, args) -> None:
    kind, _, name = key.partition(":")
    group = {"env": "environment", "header": "headers"}.get(kind)
    if args.unset:
        if not group or entry[group].pop(name, None) is None:
            raise McpImportError(f"cannot remove {key}")
        if group == "environment" and entry["type"] == "local":
            entry["command"] = remove_docker_env(entry["command"], name)
        return
    value = args.value if args.value is not None else sys.stdin.read(MAX_SOURCE + 1)
    value = text_value(value.strip(), kind)
    if not value:
        raise McpImportError("the value is empty: use --unset to remove it")
    ident = entry["id"]
    if key == "command" and entry["type"] == "local":
        known = set(secret_names(entry))
        if not set(SECRET_REF_RE.findall(value)) <= known:
            raise McpImportError("{secret:...} can only name the secrets of this server")
        no_reference(SECRET_REF_RE.sub("", value), "the command")
        words = shlex.split(value)
        if not words:
            raise McpImportError("the command is empty")
        command_warnings(words, {})
        words, inline = docker_environment(words)
        entry["command"], found = command_secrets(ident, words)
        for item, text in inline.items():
            entry["environment"][item], extra = setting(ident, item, text)
            found.update(extra)
        store_secrets(found)
    elif key == "url" and entry["type"] == "remote":
        known = set(secret_names(entry))
        if not set(SECRET_REF_RE.findall(value)) <= known:
            raise McpImportError("{secret:...} can only name the secrets of this server")
        no_reference(SECRET_REF_RE.sub("", value), "the URL")
        check_url(value)
        entry["url"], found = url_secrets(ident, value)
        store_secrets(found)
    elif group == ("environment" if entry["type"] == "local" else "headers"):
        if not (ENV_NAME_RE if group == "environment" else HEADER_RE).fullmatch(name):
            raise McpImportError(f"invalid name: {name}")
        no_reference(value, name)
        item = entry[group].get(name)
        if item is not None and "secret" in item:
            prefix = item.get("prefix", "")
            if prefix and value.lower().startswith(prefix.lower()):
                value = value[len(prefix) :]
            store_secrets({item["secret"]: value})
        else:
            item, found = setting(ident, name, value, group == "headers", placeholder=False)
            entry[group][name] = item
            store_secrets(found)
        if group == "environment" and entry["type"] == "local":
            entry["command"] = add_docker_env(entry["command"], name)
    elif kind == "secret" and name in secret_names(entry):
        store_secrets({name: value})
    else:
        raise McpImportError(f"unknown setting: {key}")


def cmd_forget(args) -> int:
    entry = find_user(args.id)
    config = load_jsonc(OPENCODE_CONFIG, {})
    if args.id in ((config.get("mcp") or {}).get("servers") or {}):
        raise McpImportError(
            f"{args.id} is enabled: run ./install.sh --mcp-only --without-mcp {args.id} first"
        )
    save_user([item for item in load_user() if item["id"] != args.id])
    drop_secrets(entry.get("secrets") or [])
    print(f"    - {args.id}: import and its secrets removed")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    sub = parser.add_subparsers(dest="action", required=True)
    imp = sub.add_parser("import")
    imp.add_argument("source", help='JSON, URL, command, or file; "-" for stdin')
    imp.add_argument("--select", default="", help="only these servers of the source (a,b)")
    imp.add_argument("--expect", default="", help="stop unless the server has this digest")
    imp.add_argument("--name", default="", help="another name for the server")
    imp.add_argument("--json", action="store_true", help="preview as JSON, write nothing")
    imp.add_argument("--dry-run", action="store_true", help="preview, write nothing")
    imp.add_argument("--yes", action="store_true", help="do not ask")
    config = sub.add_parser("config")
    config.add_argument("id")
    pick = config.add_mutually_exclusive_group()
    pick.add_argument("--set", metavar="KEY", help="command, url, env:NAME, header:NAME")
    pick.add_argument("--unset", metavar="KEY", help="env:NAME or header:NAME")
    config.add_argument("--value", help="without it the value is read from stdin")
    config.add_argument("--json", action="store_true")
    forget = sub.add_parser("forget")
    forget.add_argument("id")
    args = parser.parse_args()
    try:
        return {"import": cmd_import, "config": cmd_config, "forget": cmd_forget}[args.action](args)
    except (McpImportError, ValueError, OSError) as error:
        print(f"error: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
