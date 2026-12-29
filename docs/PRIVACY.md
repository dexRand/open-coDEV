# Privacy and telemetry

## What always leaves

Prompts and code go to the configured AI provider. That is inherent to a cloud
model. With Ollama/llama.cpp everything stays local.

## OpenCode

- `share: "disabled"` — no session sharing.
- `update: "notify"` — version check only; set `disable` for zero update calls.
- `websearch: false`.
- `webfetch: ask`.
- No analytics.

## VS Code / Code - OSS

- `telemetry.telemetryLevel: "off"`.
- `chat.disableAIFeatures: true` (hides the built-in Copilot/Chat UI).

## Local extensions

Code is in this repo. The chat only talks to `opencode serve` on `127.0.0.1`, or
to the server you set in `opencodeChat.server.url`. The Shop runs the scripts of
this repo and the editor's extension installer, which download what you install
or import. To say when a new version is available it also runs `git fetch` on this
repo, at most once a day while you use the editor; it sends nothing else, and
`openCodev.checkForUpdates: false` stops it. No analytics, no tunnels, no companion services.

## Skills

Opt-in exceptions: `search-skills` installs scripts that send your queries and the
pages to extract to the services you use (Exa, Tavily, Grok, MinerU), with keys in
`~/.openclaw/credentials/search.json` and
`~/.config/opencode/skills/mineru-extract/.env` (600); `mechanus` adds agents;
`modern-web` is installed with its official npm CLI, telemetry off.

The default skills are Markdown and reference files only:

- no hooks
- no plugins
- no auto-activation for behavioral skills (`caveman`, `ponytail`)
- no executable payloads: `scripts/`/`bin/`/`hooks/` excluded, `x` bit removed
- `impeccable` ships guidelines only, not its binary engine

Skills you import follow the same rules. **Import** and **Update** contact only
the git host you typed, with your git credentials if the repository needs them.
The source address is saved in `~/.config/opencode/skills.user.json`; a URL that
contains a token is refused. A local folder never leaves the machine.

## MCP

MCPs are off by default. When enabled:

- `proxmox`, `jcodemunch`, `filesystem`, `kubernetes` run locally;
- `context7` is remote: queries go to Context7/Upstash;
- `github` calls GitHub APIs with your token;
- `browser` drives a local Playwright browser;
- servers you import do what their author wrote: a remote one receives what the
  agent sends. Importing from GitHub downloads the README of that repository only;
- remote providers may log requests according to their policy.

`ocdeps audit` sends only package name/version to `api.osv.dev` (functional
vulnerability query).

## Secrets

- `~/.config/opencode/secrets.env`, mode `600`.
- Never committed to the repo.
- The chat extension loads it before spawning `opencode serve` and never logs
  values.
- Shell loaders source it only in interactive shells.
- After a change: `opencode service restart` for the terminal, `Srv off` then `↻`
  for the chat.

Proxmox uses its own config at `~/.config/proxmox-mcp-plus/config.json` (600).

## Permissions

Default `build` asks for `sudo`, `rm`, `git push`, `pacman`, `systemctl`, and
writes outside the workspace. `/permissions/auto` removes asks but keeps
catastrophic hard-denies.

These are guardrails, not a sandbox. Keep backups and do not run the agent
against data you cannot lose.

## Audit

- `ocdeps audit` — OSV for Playwright npm packages.
- `ocdeps check` — Node/kubectl/Playwright freshness.
- `ocdoctor` — verifies the GitHub token against `api.github.com` (use
  `--no-network` to skip). The token is sent only to GitHub and never printed.
- `ocsmoke` — calls harmless tools on enabled MCP servers (GitHub, Context7,
  Proxmox use the network). Use `--no-network` to skip those. Output never
  includes secrets or raw tool payloads.
- `ocupdate` — runs `git fetch`/`pull --ff-only` against the repo remote and
  reruns the installer. It never pushes or force-resets.
- Skill installs are pinned (except `modern-web`, which uses the latest npm
  release) and audited for analytics endpoints.
- MCP wrappers are local scripts; read them before enabling a token-based
  server.
