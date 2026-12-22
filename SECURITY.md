# Security policy

## Supported versions

Security fixes are applied to `main`. There are no maintained release branches
yet.

## Reporting a vulnerability

Please do not open a public issue for a security problem.

Use GitHub's **private vulnerability reporting** on this repository
(*Security → Advisories → Report a vulnerability*). Include:

- affected file or component;
- a short reproduction;
- impact and suggested fix, if you have one.

You will get an acknowledgement as soon as possible.

## Secrets

- Secrets live in `~/.config/opencode/secrets.env` with mode `600`.
- Secrets are never committed to the repository.
- The chat extension loads that file before starting `opencode serve` and never
  logs values.
- If a secret is exposed, rotate it immediately and update the file; then run
  `opencode service restart` and, for the chat, `Srv off` then `↻`.
- MCP token prompts are visible by default so you can verify the paste; use
  `--hide-secrets` or `ocsecrets set NAME --hide` when the screen is shared.
  GitHub tokens are verified against the GitHub API; rejected tokens leave the
  server disabled.

## MCP servers

MCP servers are off by default and only selected servers are written to the
config. The wrappers load `secrets.env`, so a token is not duplicated in
`opencode.jsonc`. Review the catalog before enabling a server:

- the filesystem server can read/write the workspace, `/tmp`, and the folders you
  add (`OPENCODE_MCP_FS_DIRS`), and only
  **read** `/etc`, `/var/log`, `/usr`, `/var/lib`;
- the GitHub server receives the token and can call GitHub APIs;
- the browser server runs a headless Playwright browser (Chromium, Firefox, or
  WebKit), not your Chrome;
- remote servers (Context7) receive the queries you send.

Remove servers you do not need with **Disable** in the Shop or
`./install.sh --mcp-only --without-mcp <id>`; `ocmcp off` and `/mcps` only
disconnect them for now.

## Imported MCP servers

A local MCP server is a program that runs as you, with your files and network. A
remote one receives what the agent sends and returns text the agent reads. The
checks below help you see what you import; they are not a sandbox.

- Nothing runs before you confirm. The dialog shows the whole command or URL, and
  the import stops if the source changed after that.
- Warnings cover shell scripts, downloads, packages without a fixed version,
  Docker with wide access or host folders, and variables such as `NODE_OPTIONS`.
  No warning does not mean safe.
- `sudo`, plain `http://` to other computers, credentials in a URL, and hidden or
  control characters are refused.
- A source cannot refer to your secrets or files: OpenCode's `{env:...}` and
  `{file:...}` are refused in commands and URLs, and ignored as values.
- Tokens go to `secrets.env` under a name of that server (`MCP_<ID>__<NAME>`),
  never to `opencode.jsonc`, `mcp.user.json`, the webview, or the Output panel.
- `mcp/bin/run.sh` starts local imports with only their own secrets, instead of all
  those in `secrets.env`. It prevents handing them over by accident; a malicious
  program can still read your files.

## Imported skills

A skill is a set of instructions that your agent follows. Importing one from the
Shop or with `install_skills.py import` means trusting its author: the checks
below limit what a source can do, they do not judge what the text says.

- Nothing from the source is executed. Git runs without hooks, submodules, LFS
  downloads, prompts, and external protocols (`ext::`); only `https`, `ssh`, and
  `file` URLs are accepted.
- The commit is pinned. For a local folder the pin is a hash of the content.
- You see the files and the warnings first, and you confirm. What is installed
  must match that preview.
- Only documents and data files are copied, without executable bits. Scripts and
  other code, `scripts/`, `bin/`, `hooks/`, and hidden files are left out.
- A symlink that leaves the skill folder refuses the skill; other symlinks are
  skipped. Paths with `..` are refused.
- Limits: 200 skills per source; 300 files, 2 MB per file, and 10 MB per skill.
- The front matter is rewritten: only name, description, and license are kept,
  and `opencode/autoinvoke` is always `false`.
- Warnings cover analytics endpoints, hidden characters, downloads piped into a
  shell, and embedded shell commands. No warning does not mean safe: read
  `SKILL.md`.

## Dependency updates

Node, kubectl, and Playwright browsers are installed in user space with no sudo:

- Node and kubectl downloads are verified against official SHA256 sums.
- Playwright MCP is pinned in `~/.config/opencode/mcp/versions.env`.
- `ocdeps check` compares installed versions with upstream LTS/stable/latest.
- `ocdeps update` updates only the user-space dependencies it manages; system
  Node/kubectl are left to the OS package manager.
- `ocdeps audit` queries OSV for the Playwright npm packages.

Run `ocdeps check` periodically and `ocdeps update` when security releases are
available. Old Node versions are kept on disk for rollback.

See [`docs/DEPENDENCIES.md`](docs/DEPENDENCIES.md) for the update policy, OSV
audit limits, and a systemd timer example.

## Permission model

The default `build` agent asks before sensitive operations (`sudo`, `rm`,
`git push`, `pacman`, `systemctl`, writes outside the workspace). The
`/permissions/auto` mode removes the asks but keeps hard-denies for catastrophic
commands.

These rules are **best-effort guardrails**, not a sandbox. Keep backups and do
not run the agent against data you cannot lose.

## Scope

In scope:

- `install.sh`, `scripts/*`, and the MCP wrappers in `mcp/bin/*`
- local extensions in `local-extension/*`
- shell loaders in `dotfiles/shell/*`
- OpenCode guardrails and commands in `dotfiles/*`

Out of scope:

- vulnerabilities in upstream OpenCode, VS Code, uv, Ruff, BasedPyright, or
  third-party skills (report them upstream);
- misconfiguration of the user's own AI provider or API keys.
