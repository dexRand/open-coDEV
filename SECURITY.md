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
  `opencode service restart`.
- MCP token prompts are visible by default so you can verify the paste; use
  `--hide-secrets` or `ocsecrets set NAME --hide` when the screen is shared.
  GitHub tokens are verified against the GitHub API; rejected tokens leave the
  server disabled.

## MCP servers

MCP servers are off by default and only selected servers are written to the
config. The wrappers load `secrets.env`, so a token is not duplicated in
`opencode.jsonc`. Review the catalog before enabling a server:

- the filesystem server can read/write the workspace and `/tmp`, and only
  **read** `/etc`, `/var/log`, `/usr`, `/var/lib`;
- the GitHub server receives the token and can call GitHub APIs;
- the browser server launches Chrome;
- remote servers (Context7) receive the queries you send.

Disable servers you do not need with `ocmcp off` or `/mcps`.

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

- `install.sh` and `scripts/*`
- local extensions in `local-extension/*`
- shell loaders in `dotfiles/shell/*`
- OpenCode guardrails and commands in `dotfiles/*`

Out of scope:

- vulnerabilities in upstream OpenCode, VS Code, uv, Ruff, BasedPyright, or
  third-party skills (report them upstream);
- misconfiguration of the user's own AI provider or API keys.
