# Troubleshooting

Start with the health check:

```bash
ocdoctor
```

It names the broken component (OpenCode, config, secrets, MCP, token,
dependencies, extensions, skills) without printing secret values.

## OpenCode chat

- **Deprecated model** → open a **New Session**; set a valid default in
  `~/.config/opencode/opencode.jsonc`.
- **Web UI shows “Connect to a server”** → press `↻` or run
  `OpenCode: Restart Server`.
- **Web UI does not load in the webview** → use
  `OpenCode: Open UI in Editor Tab`.
- **Chat does not start** → check `opencodeChat.server.command`, that
  `opencode` is in `PATH`, and `opencodeChat.server.autoStart`.
- **Server already running** → set `opencodeChat.server.url` and, if needed,
  `opencodeChat.server.password`.
- **Logs** → Output (`Ctrl+Shift+U`) → **OpenCode Chat** channel.
- **Stop everything** → `Srv off` in the chat toolbar, or
  `OpenCode: Stop Server`; `↻` restarts it.
- **MCPs stay off after restart** → `MCP: on/off` or `ocmcp status`.

## Python debug

- **“No module named debugpy”** → `uv add --dev debugpy` and `uv sync`.
- **Missing `.venv`** → debugging has `preLaunchTask: "Python: uv sync"`; you
  can also run `uv sync` manually.
- **Wrong interpreter** → check `python.defaultInterpreterPath` and
  `.vscode/launch.json` (`python` points to `.venv/bin/python`).
- **Pylance/ms-python installed later** → keep
  `python.languageServer: "None"` to avoid a second language server.

## MCP and dependencies

- **MCP shows `disabled`** → run `./install.sh --list-mcp`; install the missing
  prerequisite or use `--no-deps` intentionally.
- **Node missing** → `./install.sh --with-mcp <server>` installs Node in
  `~/.local/share/open-codev/node`; or install system Node.
- **Browser MCP does not start** → run `./install.sh --with-mcp browser`;
  Playwright downloads the browser. No system Chrome is required.
- **Kubernetes MCP disabled** → provide `KUBECONFIG` or `~/.kube/config`; kubectl
  is installed automatically by `--with-mcp kubernetes`.
- **GitHub MCP disabled** → the token is missing or rejected by GitHub
  (`401/403`). Re-enter it visibly with
  `./install.sh --with-mcp github --replace-secrets`, then restart OpenCode.
  No GitHub username is needed: the token already identifies the account.
- **Token changes not visible** → `opencode service restart`.
- **Too many `.bak.*` files** → `ocdoctor --prune-backups 10 --dry-run`,
  then rerun without `--dry-run`. Only installer-generated backups are touched.
- **Check/update/audit** → `ocdeps status`, `ocdeps check`, `ocdeps update`,
  `ocdeps audit`. See [DEPENDENCIES](DEPENDENCIES.md).
- **MCP toggle errors** → the runtime toggle uses OpenCode's experimental
  connect/disconnect API; check the OpenCode version.
- **Context7 rate limit (`429`)** → it is using anonymous access. Add the free
  key with `ocsecrets set CONTEXT7_API_KEY`, then
  `./install.sh --with-mcp context7` and `opencode service restart`.

## Shell

- **Fish error after install** → `fish -n ~/.config/fish/conf.d/open-coDEV.fish`;
  the installer skips invalid snippets on the next run.
- **Monochrome prompt** → reopen the terminal after `install.sh`; the bash block
  sets `PS1`, colored `ls`/`grep`.
- **`ocmcp`/`ocdeps`/`ocsecrets`/`ocdoctor` not found** → reopen the shell or check
  `~/.config/opencode/bin/`.
- **Remove the setup** → `./install.sh --uninstall` (see
  [Install](INSTALL.md#uninstall)).
- **`ocupdate` refuses to run** → commit/stash your changes or use `--force`;
  `ocupdate --check` reports whether the branch is behind. A non-ff history is
  never reset or merged automatically.

## VS Code

- **Keyring popup** → choose *Use weaker encryption* or set
  `"password-store": "basic"` in `~/.vscode-oss/argv.json`.
- **Layout on the left** → drag the OpenCode view to the secondary sidebar once.

## Installation

- **Editor command not found** → `EDITOR_CLI=code ./install.sh` or
  `EDITOR_CLI=codium ./install.sh`.
- **Python too old** → installer requires Python 3.10+.
- **`install.sh` dry-run** → `./install.sh --dry-run`; it must not write config.
- **Conflicting flags** → `--only-*` cannot be combined with `--with-*`/`--without-*`.
