# Changelog

All notable changes to open-coDEV are documented here.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

## [0.5.1] - 2026-12-29

### Fixed

- Chat: the full OpenCode page (`opencodeChat.ui: "web"`) works also on OpenCode 2.6.3 and
  later, 2.7 included. No need to stay on 2.5.1. The reload button keeps the session the
  chat was opened with, also after the server restarts. The first opening with a new
  OpenCode version can stop the window for up to a minute: the chat says it before.
- Shop: when a new version of a skill pack drops a skill, the card no longer shows
  **Update** forever. The dropped skill is removed, unless you changed it.
- Chat: a message sent at the very moment the server dies starts a new server instead of
  going back to the input box.

## [0.5.0] - 2026-12-29

Updates from inside the editor, with a **stable** and a **latest** channel; four new
languages; your own skills and MCP servers. To update from 0.4.0 see
[Install → Update](docs/INSTALL.md#update).

### Added

- Optional language packs **Rust**, **Go**, **Bash**, and **Markdown**:
  `./install.sh --with-lang rust,go,bash,markdown` or Shop → Languages. The default
  is still C + Python.
- The Markdown pack is for Obsidian-like notes: `[[links]]`, backlinks, graph, tags,
  and daily notes (Foam), plus tables.
- `new-project.sh --lang rust|go|bash` (also Shop → Create project): `cargo init`,
  `go mod init`, or a strict Bash script, with `F6` run and `F5` debug.
- The installer, the Shop, and `new-project.sh` list the missing tools of these
  packs with the install command for the distro; `--with-system-deps` offers to
  install them.
- Import skills from a source you choose: `owner/repo`, a git URL, a GitHub
  folder link, or a local folder. **Import skill…** in Shop → Skills, or
  `python3 scripts/install_skills.py import <source> [--select a,b]`. Shows the
  files and the warnings before installing, pins the commit, and never
  overwrites a catalog or user-made skill. See `docs/SHOP.md` and `SECURITY.md`.
- Imported skills appear in the Shop with the catalog ones (badge `imported`),
  with Install/Repair/Remove, **Update** (old and new commit, then a
  confirmation), and **Forget**. The list is in
  `~/.config/opencode/skills.user.json`; `--uninstall` keeps it, `--purge`
  deletes it.
- Import MCP servers: **Import MCP…** in Shop → MCP, or `scripts/mcp_import.py`.
  From a GitHub repository (its README), the JSON of a README, a URL, a command, or
  a file. Shows the whole command and the warnings first; tokens go to
  `secrets.env`, and a local server gets only its own. See `docs/SHOP.md`.
- Two update channels: **stable** (releases only) and **latest** (every change, as before).
  Choose in the Shop, under the title, or with `ocupdate --channel stable`.
- The Shop says when a new version of open-coDEV is available: one notification, an item in
  the status bar, a number on the Shop icon, and in the Shop the list of the changes
  with a blue **Update** button (otherwise it says **Check for updates**). It looks at
  most once a day, only while you use the editor. `openCodev.checkForUpdates` turns it off.
- MCP settings in the Shop: **Configure** edits command, URL, variables, headers,
  and tokens of imported servers, the folders of Filesystem, and the browser of
  Browser. **Sign in** for remote servers that need it, **Open config**, and the
  reason when a server fails to start.

### Changed

- Shop: one refresh button. The one in the title bar did the same thing.
- Updates are much faster: skills already at the pinned version and intact are not
  downloaded again, the editor starts once for all the extensions, and Windows shortcuts
  are written again only if something changed. **Install** and **Repair** in the Shop still
  install again, `./install.sh --with-wsl-launcher` still writes the shortcuts.
- `mechanus` bundle updated to `caa0742`: every agent runs on
  `deepseek/deepseek-flash`, the builder on low effort, the arbiter has new review
  rules, and the method is written in English (the agents still answer in your language).
  To update an existing install: Shop → Skills → mechanus → Update. Models you chose
  yourself are kept.
- WSL: the `open-coDEV` shortcut can be pinned to the Windows taskbar (it now points
  to `cmd.exe` instead of a `.cmd` file). Run `./install.sh --with-wsl-launcher` to
  update it.

### Fixed

- WSL: the `open-coDEV` shortcut and `ocode` open VSCodium also when WSL has lost the entry
  that starts Windows programs (a container with systemd can remove it). If the shortcut
  cannot open it, a Windows message says why.
- Shop: removing a language pack keeps the extensions another installed pack needs
  (CodeLLDB is used by C and Rust).
- Removing a pack no longer leaves an empty `code-runner.executorMap` in the settings.
- Shop: skill cards show their repository instead of `true`.
- Shop in a WSL window of VSCodium for Windows: language packs wrote settings and
  snippets to the WSL server folder, which the editor does not read. They now go to
  the Windows profile. For packs installed from the Shop with v0.4.0, press Repair.
- Shop: Repair on the Browser MCP no longer switches it back to Chromium.
- `modern-web` and the MCPs that need Node failed to install where `libatomic` is
  missing (Ubuntu on WSL): the installer now falls back to the previous Node LTS.
- Shop: **Setup models** offers the current model first, with its effort suffix
  (`#high`, `#low`), so confirming no longer drops it.
- A credential filled in for an imported MCP server is stored as a secret instead of in
  clear text in `mcp.user.json` and `opencode.jsonc`.
- `ocmcp restart <server>` restarts only the named servers and leaves the others connected.
  An unknown name stops it before anything is disconnected.
- `install.sh` saves your own snippets as `.bak.<timestamp>` before installing those of a
  language pack.
- `new-project.sh --lang python` works with capitals, dots, and repeated separators in the
  name, and prints the right run commands.
- `ocdeps update` exits with an error when the Playwright update fails, instead of saying
  `update complete`.
- The Kubernetes MCP is enabled when `KUBECONFIG` in `secrets.env` uses `$HOME`, `~`, or a
  list of files.
- `ocupdate --non-interactive` keeps the saved install flags.
- `ocsmoke` sends the real key for `{env:NAME}` settings, such as the Context7 one, and
  hides secrets in its error messages.
- Reinstalling `search-skills` keeps the saved MinerU token.
- Removing `mechanus` after more than one install takes its agents and default agent out of
  the config and restores yours.
- Installing a catalog skill no longer replaces a skill folder you made with the same name;
  an interrupted install can be repeated.
- Chat: new sessions work again when `opencodeChat.model` is set.
- Chat: **Stop** ends the running state, and failed runs and tools show their error.
- Chat: queued messages show their text instead of `(message)`.
- Chat: secrets containing `$`, quotes, or spaces reach the server unchanged.
- `ocdoctor --prune-backups` also counts and removes old snippet backups.
- `install.sh` no longer makes a new `keybindings.json` backup at every run when `cmp` is
  missing.
- fish: secrets with apostrophes, `$`, `~`, or backslashes are loaded with their exact value.
- MCP import: more API key formats, and keys inside a URL, are stored as secrets.
- New command **Open Path (Windows or Linux)…**: in a WSL window it opens a folder or file
  from a Windows path such as `C:\Users\me\project`.
- Chat: **Add Selection** keeps the text you are typing, and a message that fails to send
  goes back to the input box.
- Repairing or updating `mechanus` keeps the models chosen with **Setup models**.
- Installing a language pack no longer replaces your own settings (default terminal, chat
  agent, theme, Code Runner).
- Folders and kubeconfig paths with an apostrophe are read correctly.
- Shop: after **Set token**, **Repair** uses the new GitHub token without asking again.
- Variables added with **Configure** to an imported Docker MCP server reach the container.
- Symlinked `settings.json` and `opencode.jsonc` stay symlinks: the linked file is updated.
- `ocdoctor` checks the extensions in the right editor and does not require the Python
  debug one.
- The installer no longer uses a system Node older than 22 for MCP servers and skills.
- `install.sh --uninstall` also removes the `mechanus` agents and restores your default
  agent.
- `ocdoctor` checks the Linux editor again after a switch to `--wsl-editor linux`.
- Shop: a skill card shows **Update** when the repository has a newer version.
- Shop: **Update open-coDEV** downloads and installs the new version; `ocupdate` no longer
  stops because of untracked files.
- Chat: replies appear again after the server restarts or its address changes.
- Chat: tool cards, token counts and errors stay after a new message, Stop, or a reload.
- Chat: when the server cannot start, the reason appears at once instead of after 45 seconds.

## [0.4.0] - 2026-12-22

### Added

- README (EN/IT): Windows (WSL) quick start.
- `mechanus` plugin bundle (AGPL-3.0): installs the Mechanus skill plus the
  `MONOLITH-00`, `ASU-001`, `ARBITER`, and `RECON` OpenCode agents, with config
  merge/backup and clean removal. Available from Shop → Skills or
  `./install.sh --with-skill mechanus`; see `docs/PLUGINS.md`.
- Shop installs CLI skills such as `modern-web` through the official
  `modern-web-guidance` CLI with telemetry disabled (`--telemetry=false`,
  `DISABLE_TELEMETRY=1`, `~/.mwgrc`), and removes them from the Shop.
- `search-skills` is installable from Shop → Skills as a Python pack:
  `search-layer`, `content-extract`, and `mineru-extract` with scripts plus a
  dedicated venv (`requests`, `trafilatura`, `beautifulsoup4`, `lxml`). OpenClaw
  paths are rewritten to the open-coDEV skills directory.
- Shop **Setup keys** action for `search-skills`: password prompts for Exa,
  Tavily, Grok, and MinerU; writes `~/.openclaw/credentials/search.json` and
  `mineru-extract/.env` with mode 600; shows only which key names are set.
- Shop **Setup models** action for `mechanus`: quick-pick per agent from
  `opencode models` with current defaults preselected; writes model fields to
  `opencode.jsonc` with backup and shows models on the card.
- Shop MCP setup: **Setup Proxmox** (host, port, user, token name/value ->
  `config.json` mode 600 with backup) and **Setup kubeconfig** (file picker ->
  `KUBECONFIG` in `secrets.env`). `install_mcp` now also reads `KUBECONFIG`
  from `secrets.env` when checking prerequisites.
- `--with-wsl-launcher` inside WSL installs the launcher in
  `%LOCALAPPDATA%\open-coDEV` and creates Desktop/Start Menu shortcuts through
  Windows interop; `--uninstall` removes them. The distro is checked against
  `wsl.exe -l -q`. Tested on Windows 11 + WSLg (shortcut, drag-and-drop of a
  folder with spaces, `&`, `'`, parentheses, `^`, and accents).
- `ocdoctor` reports a `wsl` line (WSLg, interop, systemd) inside WSL.
- WSL: `ocode [folder]` opens a WSL folder in VSCodium for Windows through
  Open Remote - WSL (`scripts/wsl_editor.py`, installed as
  `open-codev-wsl-editor.py`); the shortcut uses it too.
- WSL interop: when systemd dropped the `WSLInterop` handler, the installer
  offers (with sudo confirmation) to write `/etc/binfmt.d/WSLInterop.conf`
  (`:WSLInterop:M::MZ::/init:PF`) and restart `systemd-binfmt`; `ocdoctor`
  prints the fix when interop is off.
- Chat: `opencodeChat.webOnNewServers` keeps the web UI in the webview on
  OpenCode 2.6+ instead of the automatic native fallback (also offered as
  *Try web UI anyway* in the fallback warning).

### Changed

- WSL editor (issue #16): inside WSL the installer now uses **VSCodium for
  Windows** with the `jeanp413.open-remote-wsl` extension instead of a Linux
  editor shown through WSLg, where Electron 43 frameless windows keep their
  32 px shadow when maximized (content shifted, close button off screen, mouse
  offset; microsoft/wslg#1015). It installs VSCodium with winget after asking
  (per user, no admin), installs the extension, pre-downloads the matching WSL
  server (avoids "Could not establish connection to WSL distro" on the first
  start), starts that server itself in its own session with the login `PATH`
  (otherwise it dies with the first window and the extension's 2.5 s restart
  wait leaves the OpenCode panel empty), installs the extensions in the WSL server, writes settings and
  keybindings to the Windows profile, and imports missing Linux editor
  settings (not `window.*`). `ocdoctor` checks the Windows editor, the
  extension, and the server. `--wsl-editor linux` (or `EDITOR_CLI`) keeps the
  Linux editor; maximize/restore and quit/reopen were measured on two monitors
  with different DPI.
- Chat `⧉` button: on OpenCode 2.6+ it opens the web UI in the system browser
  (`vscode.env.openExternal`), since Simple Browser is a webview too.
- Chat web UI compatibility: OpenCode 2.6's full web UI can segfault the
  `DedicatedWorker` inside the VS Code/Electron webview and freeze the window.
  The extension default is now `native` for new setups; to keep the full web UI
  and session view, pin the chat server with
  `opencodeChat.server.command` to OpenCode 2.5.1 (system CLI/TUI can stay on
  2.6+). `settings.template.json` no longer overwrites `opencodeChat.ui`, so an
  explicit user choice survives installs. Installs that still have `"web"` are
  protected too: with a 2.6+ server the chat switches to the native view for
  the session and explains how to pin 2.5.1 (see Troubleshooting); changing
  `opencodeChat.server.command` or `server.url` retries the web UI.
- Chat MCP control: the toolbar button (`MCP 1/3`) opens a panel with one
  switch per MCP server plus *All on* / *All off*, and `Ctrl+Alt+M` opens a
  checklist instead of turning every MCP off. Servers switched off are
  remembered per workspace and turned off again after each chat server
  restart. `Srv off` can also stop the OpenCode background service.
- Editor theme defaults to dark (`Default Dark Modern`) through the new
  `settings.defaults.json`, applied only when the user has not set a theme.
- The installer picks the first Linux editor among `code-oss`, `codium`, and
  `code` when `EDITOR_CLI` is not set (was always `code-oss`).
- WSL launcher: `wslg.exe` (no console window, `wsl.exe` fallback), folder
  passed with `--cd` instead of shell quoting, editor started from an
  interactive login shell so `PATH` matches a terminal; new
  `uninstall-shortcut.ps1`.
- CI now runs a container matrix for Debian (`debian:bookworm`) and Fedora
  (`fedora:latest`) in addition to Ubuntu.

### Fixed

- `ocdoctor`, `ocmcp`, and the Shop said no MCP was configured (or not connected)
  when the OpenCode background service had just started: servers are listed only
  after a moment and stay `pending` for some seconds. They now wait for the
  configured servers, with a limit.
- User-space Node install could keep the downloaded archive instead of the
  extracted folder (both start with `node-`; it depended on directory order),
  leaving `node/current/bin/npx` missing: the `modern-web` skill and the
  Node-based MCPs (`filesystem`, `github`, `kubernetes`, `browser`) then
  failed with "Not a directory". Only a directory is taken now, a broken
  leftover is replaced, and a Node that does not run stops with the reason.
- Node 26 needs `libatomic` (missing on Ubuntu/WSL without the C toolchain):
  the error names the package, and `--with-system-deps`, README, and Install
  now include `libatomic1`/`libatomic`.
- Shop MCP cards never showed Enable/Repair/Disable: the MCP data lacked the
  `repo` flag the cards check, so they always said "Repository not found".
- The Shop could not install or configure languages, MCPs, or skills when the
  clone was not in `~/open-coDEV` and the editor opened another folder (e.g. the
  WSL launcher opens the home): `install.sh` now saves the clone path in
  `~/.config/opencode/open-codev.repo`, read by the Shop and by `ocupdate`
  (which also failed outside the clone).
- The web chat follows the editor theme: the iframe gets `color-scheme`
  from VS Code's `vscode-dark`/`vscode-light` body class, so the OpenCode web
  UI is no longer white under WSLg (where the OS reports a light scheme).
- The installer checks the OpenCode version: with 1.x it stops before writing
  anything (OpenCode 1 rejects the V2 permissions in `opencode.jsonc`) and,
  after confirmation, upgrades through `https://opencode.ai/v2/install`,
  keeping a copy of the old binary. README and Install now point to the v2
  install script: `https://opencode.ai/install` installs 1.x.
- Inside WSL the installer no longer uses the Windows VS Code shim
  (`/mnt/c/.../code`): it wrote settings and local extensions where that editor
  never reads them. Forcing it with `EDITOR_CLI` now stops with an error, and
  `ocdoctor` no longer lists extensions from the Windows editor.
- Inside WSL the Linux `code`/`codium` script asks "install it in Windows
  instead? [y/N]". The installer, `ocdoctor`, the launcher, and the shell
  blocks now set `DONT_PROMPT_WSL_INSTALL=1`, so nothing waits on that prompt.

## [0.3.0] - 2026-12-16

### Added

- `local.open-codev-shop`: Shop webview with Languages/MCP/Skills tabs, search,
  refresh, loading/empty/error states, and a local-only CSP.
- Shop Languages actions: install/repair extensions plus pack settings/snippets,
  remove only unchanged managed values, and create C/Python projects.
- Shop MCP actions: enable/repair/disable via `install.sh --mcp-only`, runtime
  status from `opencode mcp list`, prerequisite/token prompts, and secret input
  through `secrets.py set --stdin`.
- Shop Skills actions: status from `skills.lock.json`, install/repair from the
  pinned catalog, remove via `install_skills.py remove`, and catalog audit/notes.
- `install_skills.py remove` removes only lock-listed directories and keeps
  user-added skills; shop skill catalogs now include `autoinvoke` and `note`.
- Complete Shop test/config coverage (`make test`) and manual smoke-test
  checklist in `docs/SHOP.md`.
- `mcp_smoke.py` / `ocsmoke` / `make smoke`: harmless tool-level smoke tests for
  configured MCP servers, with `--only`, `--no-network`, `--json`, clear skip
  reasons, token masking, and no raw payload output.
- Browser MCP wrapper now passes `--browser chromium` for the Playwright-managed
  browser instead of relying on system Chrome; browser smoke test navigates a
  local `data:` page, snapshots it, and closes it.
- `ocupdate` / `scripts/update.py`: self-update with dirty-tree guard, fetch and
  ff-only pull, `--check`, `--dry-run`, `--force`, and rerun of `install.sh` using
  flags saved in `~/.config/opencode/install.args`. Never pushes or force-resets.
- `install.sh` records reusable flags in `~/.config/opencode/install.args`
  (excluding one-shot `--replace-secrets`).
- `install.sh --mcp-only`, `install_mcp.py list --json`, and
  `secrets.py set --stdin`.
- `scripts/apply_lang.py`: single-pack settings/snippet apply, check, and remove
  with backups and user-change preservation.
- `scripts/shop_catalog.py`: deterministic Shop catalogs generated from the
  language, MCP, and skill manifests, with `--check` drift detection.
- `ocdoctor --prune-backups N`: keeps the newest N installer-generated backups
  per file, with `--dry-run`; only known `*.bak.<timestamp>` files are touched.
- `--with-system-deps`: opt-in guided installation of gcc/clang/gdb/make/uv
  with a distro-specific command, explicit confirmation before `sudo`, and
  no `sudo` in `--non-interactive` or `--dry-run`.
- `--with-wsl-launcher`: generates a Windows `.cmd` launcher and a PowerShell
  shortcut script for Code - OSS/VSCodium inside WSL, plus a README. It does not
  install anything natively on Windows. Static-tested; a real Windows run is
  still pending.
- `install.sh --uninstall`: removes shell blocks, local extensions, managed MCP
  entries, wrappers, commands, and installed skills; keeps secrets, user
  settings, projects, and backups by default. `--remove-extensions` also removes
  marketplace extensions; `--purge` also removes `secrets.env` and the
  user-space dependency tree.
- `ocdoctor` / `scripts/doctor.py`: health check for OpenCode, config and
  guardrails, `secrets.env` permissions, chat service, MCP handshakes, GitHub
  token (verified without printing it), user-space dependencies, local
  extensions, skills, and the C/Python toolchain. Supports `--json`,
  `--strict`, and `--no-network`.

## [0.2.0] - 2026-12-04

### Added

- MCP catalog (`mcp/catalog.json`) and manager (`scripts/install_mcp.py`) with
  `--with-mcp`, `--without-mcp`, `--only-mcp`, `--list-mcp`, and
  `--non-interactive`.
- Servers with missing prerequisites are written as `disabled: true` instead of
  failing the install.
- MCP wrappers for filesystem, GitHub, Kubernetes, and Chrome DevTools, with
  secrets loaded from `secrets.env`.
- Filesystem policy: writable workspace + `/tmp` + `OPENCODE_MCP_FS_DIRS`;
  read-only `/etc`, `/var/log`, `/usr`, `/var/lib`.
- Runtime MCP toggle: `/mcps` in the web UI, an `MCP: on/off` button in the
  chat toolbar, `Ctrl+Alt+M` and command-palette actions in the VS Code chat,
  and `ocmcp off|on|status|toggle` for the background service.
- `Srv off` toolbar button and `OpenCode: Stop Server` command stop the chat's
  `opencode serve` process entirely; `↻` restarts it.
- `scripts/mcp-toggle.sh` and `scripts/install_mcp.py` in the test/CI suite.
- Automatic user-space dependencies for selected MCPs: Node LTS, kubectl stable,
  and Playwright browser, with SHA256 verification and no sudo.
- `ocdeps status|check|update|audit` with `deps.lock.json`; Playwright MCP
  pinned in `versions.env`; OSV audit for Playwright npm packages.
- `browser` MCP switched to Playwright (Chromium/Firefox/WebKit) instead of
  system Chrome; `--browser` selects the engine.
- `--no-deps` to skip dependency installation.
- `docs/DEPENDENCIES.md`, `make deps-*`, `ocdeps check --strict`, and a systemd
  timer example for explicit, auditable updates.
- `chrome-devtools` legacy cleanup and opt-in `browser` MCP.
- 30 skills and language-pack tests unchanged; MCP tests added.

### Fixed

- JSONC parsing now tolerates trailing commas, so `~/.code-index/config.jsonc`
  (jCodeMunch) can be updated without corrupting the file.
- MCP token prompts are visible by default (with a masked preview after save);
  `--hide-secrets` restores hidden input; `--replace-secrets` re-prompts over an
  existing token even when a token is already saved (and no longer depends on
  Docker being ready).
- GitHub tokens are verified against the GitHub API, the authenticated login is
  printed, and rejected tokens are configured `disabled`. No username prompt is
  needed.
- GitHub MCP uses `protocol: "legacy"` to avoid duplicate initialize errors.
- `ocsecrets` command to list, check, set, and unset entries in
  `~/.config/opencode/secrets.env` with visible or hidden input and mode 600.

### Changed

- READMEs are now short entry points; technical documentation lives in `docs/`
  (`INSTALL`, `ARCHITECTURE`, `LANGUAGES`, `OPENCODE`, `MCP`, `DEPENDENCIES`,
  `PRIVACY`, `TROUBLESHOOTING`, `DEVELOPMENT`, `ROADMAP`).
- Simplified the banner: wordmark and terminal mark only, no taglines/chips.
- Removed the telemetry badge and telemetry marketing lines from the READMEs.
- Scripts, installers, catalogs, and extension code/messages are now in English;
  the Italian README and internal plans remain Italian.
- `--non-interactive` is meaningful again: it skips MCP token prompts.
- MCP config is merged with backup and tracked in `mcp-managed.json`.

## [0.1.0] - 2026-12-04

### Added

- Multi-distro `install.sh` with `--with-lang`, `--without-lang`,
  `--only-lang`, `--with-skill`, `--without-skill`, `--only-skill`,
  `--shell`, `--dry-run`, and `--skip-*` flags.
- C language pack: clangd, CodeLLDB, snippets, template, CodeLens.
- Python language pack: `uv init` workflow, Ruff, BasedPyright, Even Better
  TOML, project-local `debugpy` debugger, no Pylance/`ms-python.python`.
- `scripts/new-project.sh` for C and Python projects.
- 30 pinned OpenCode skills with `skills.lock.json`; `caveman` and `ponytail`
  are opt-in at invocation time (`opencode/autoinvoke: false`); `impeccable`
  ships guidelines only.
- `secrets.env` handling (mode 600) and idempotent bash/zsh/fish loaders, with
  `bash -n`/`zsh -n`/`fish -n` validation before installation.
- OpenCode guardrails, `auto` agent, hard-deny policies, and `/permissions`
  commands.
- Deep settings merge with timestamped backups.
- Local extensions: OpenCode web UI, add-to-chat/CodeLens, Python debug adapter.
- Bilingual documentation (`README.md`, `README.it.md`), banner, badges,
  `CONTRIBUTING.md`, `SECURITY.md`, `LICENSE`, `Makefile`, `scripts/test.sh`,
  and GitHub Actions CI.
- `docs/` technical documentation: installation, architecture, languages,
  OpenCode, MCP, dependencies, privacy, troubleshooting, development, roadmap.
  READMEs are now concise entry points.
