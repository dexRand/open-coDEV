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
- **Code - OSS “window is not responding” when the chat opens** → OpenCode 2.6's
  full web UI can crash the Electron webview worker (`DedicatedWorker` segfault).
  With `opencodeChat.ui = "web"` and a 2.6+ server the chat now switches to the
  native view by itself and says why. `⧉` then opens the web UI in the system
  browser, and *Try web UI anyway* (or `opencodeChat.webOnNewServers: true`)
  keeps it in the webview at your own risk. To keep the full web UI/session view, pin
  the chat server to OpenCode 2.5.1 in its own folder (the official script
  always installs into `$HOME/.opencode/bin`, so give it a separate `HOME`):

  ```bash
  curl -fsSL https://opencode.ai/v2/install -o /tmp/opencode-install
  HOME="$HOME/.local/share/open-codev/opencode-2.5.1" SHELL=/bin/sh \
    bash /tmp/opencode-install --version 2.5.1
  ```

  Then set `opencodeChat.server.command` to the full path
  `/home/<user>/.local/share/open-codev/opencode-2.5.1/.opencode/bin/opencode`
  (no `~`) and restart the chat. The system `opencode` CLI/TUI stays on 2.6+;
  only the chat server uses the pinned binary. `--uninstall --purge` removes it.
- **Web UI does not load in the webview** → use
  `OpenCode: Open UI in Editor Tab`.
- **Chat does not start** → check `opencodeChat.server.command`, that
  `opencode` is in `PATH`, and `opencodeChat.server.autoStart`.
- **Server already running** → set `opencodeChat.server.url` and, if needed,
  `opencodeChat.server.password`.
- **Logs** → Output (`Ctrl+Shift+U`) → **OpenCode Chat** channel.
- **Stop everything** → `Srv off` in the chat toolbar, then *Stop chat +
  background service*; or `OpenCode: Stop Server` and `opencode service stop`.
  `↻` restarts the chat.
- **An MCP stays off after restart** → the chat remembers servers you switched
  off in this workspace: switch it on in the `MCP` panel or with `Ctrl+Alt+M`.
  For the terminal service: `ocmcp status`.
- **MCP list empty right after start** → OpenCode starts MCPs lazily; open the
  `MCP` panel again after a few seconds.

## Python debug

- **“No module named debugpy”** → `uv add --dev debugpy` and `uv sync`.
- **Missing `.venv`** → debugging has `preLaunchTask: "Python: uv sync"`; you
  can also run `uv sync` manually.
- **Wrong interpreter** → check `python.defaultInterpreterPath` and
  `.vscode/launch.json` (`python` points to `.venv/bin/python`).
- **Pylance/ms-python installed later** → keep
  `python.languageServer: "None"` to avoid a second language server.

## MCP and dependencies

- **MCP shows `disabled`** → its Shop card or `./install.sh --list-mcp` names what is
  missing. Install it, or fill in the value on the card (**Configure** for imported
  servers, **Set token** or **Setup …** for the others), then press **Repair** or
  re-run `./install.sh --with-mcp <server>`: it stays disabled until then.
- **An MCP does not start** → its card in Shop → MCP shows `Failed:` and the reason
  (in a terminal: `opencode mcp list`). `… not found`: install that program.
  `… missing from secrets.env`: set the value with **Configure** or **Set token**.
  Then restart the chat server (`Srv off`, then `↻`).
- **MCP shows `Sign-in needed`** → press **Sign in** on its Shop card, or run
  `opencode mcp auth <id>`; finish in the browser, then refresh the Shop.
- **`has no configuration block` when importing from GitHub** → that README shows no
  JSON: open it and paste its command (`npx …`, `uvx …`, `docker run …`) instead.
- **Node missing** → `./install.sh --with-mcp <server>` installs Node in
  `~/.local/share/open-codev/node`; or install system Node 22+.
- **Browser MCP does not start** → press **Repair** on its Shop card, or run
  `./install.sh --with-mcp browser` (repeat `--browser firefox` or `webkit` if you
  chose one: without it the MCP goes back to Chromium). Playwright downloads the
  browser. No system Chrome is required.
- **Kubernetes MCP disabled** → provide `KUBECONFIG` or `~/.kube/config`; kubectl
  is installed automatically by `--with-mcp kubernetes`.
- **GitHub MCP disabled** → the token is missing or rejected by GitHub
  (`401/403`). Re-enter it visibly with
  `./install.sh --with-mcp github --replace-secrets`, then restart OpenCode.
  No GitHub username is needed: the token already identifies the account.
- **Token changes not visible** → in the chat, `Srv off` then `↻`; for the terminal,
  open a new one (it reloads `secrets.env`) and run `opencode service restart`. They
  are separate servers.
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
- **`ocode`/`ocmcp`/`ocdeps`/`ocsecrets`/`ocdoctor`/`ocsmoke`/`ocupdate` not found** →
  reopen the shell or check `~/.config/opencode/bin/`.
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

## WSL

- **No Shop icon, no OpenCode chat** → plain VSCodium was opened: it is a
  Windows-only window without the open-coDEV extensions. Open the **open-coDEV**
  shortcut or run `ocode` in a WSL terminal; the bottom left corner must show
  `WSL: <distro>`.
- **The shortcut has no "Pin to taskbar"** → it was made by v0.4.0 or older. Re-run
  `./install.sh --with-wsl-launcher` inside WSL to recreate it.
- **Linux editor (WSLg): maximize/restore broken** → after □ or Snap the window
  looks windowed while the buttons show "maximized", or after restore the close
  button is off screen and the mouse is offset. Electron 43 frameless windows
  keep their 32 px shadow when maximized and WSLg shows it
  ([microsoft/wslg#1015](https://github.com/microsoft/wslg/issues/1015)); no
  flag or setting removes it. Use the default VSCodium for Windows
  (`./install.sh` without `--wsl-editor linux`), or
  `"window.titleBarStyle": "native"`. Win+Down recovers a stuck window.
- **"Could not establish connection to WSL distro"** or an **empty OpenCode
  panel** after closing another VSCodium window → the WSL server was started by
  the extension and died with the window that started it; the restart took
  longer than the extension waits (2.5 s). Close the window and open it again
  from the shortcut or with `ocode`: they download and start the server
  themselves, in its own session, so it no longer depends on a window.
- **Sessions or settings missing in VSCodium for Windows** → it has its own
  profile (`%APPDATA%\VSCodium\User`). `./install.sh` copies the Linux editor
  settings it lacks (for example `opencodeChat.ui: "web"` for the sessions
  list); set others in *Preferences → Settings*. OpenCode sessions live in the
  WSL OpenCode server, not in the editor, so they are all still there.
- **`codium .` in WSL opens a Windows window without the WSL extensions** →
  use `ocode .` (or the shortcut): it opens the folder through Open Remote - WSL.
- **"WSL interop is off"** / **`interop no`** in `ocdoctor` → Windows programs
  cannot start from WSL. The `open-coDEV` shortcut and `ocode` work anyway, updates do
  not. A container with systemd that runs `--privileged` can cause it. With systemd: `echo ':WSLInterop:M::MZ::/init:PF' |
  sudo tee /etc/binfmt.d/WSLInterop.conf && sudo systemctl restart
  systemd-binfmt` (`./install.sh` offers it); otherwise `wsl --shutdown` from
  Windows ([Install → WSL interop](INSTALL.md#wsl-interop)).
- **"'code' is the Windows editor"** → with `--wsl-editor linux`, `code` is
  often the Windows VS Code. Install VSCodium in the distro
  ([Install → WSL](INSTALL.md#linux-editor-wslg)) or use the default VSCodium
  for Windows.
- **`WSL_E_DISTRO_NOT_FOUND` when opening the shortcut** → the launcher has an
  old or wrong distro name. Re-run `./install.sh --with-wsl-launcher` inside the
  distro, or pass `--wsl-distro NAME` with a name from `wsl.exe -l -q`.
- **Shortcut does nothing** → check `ocdoctor`. With VSCodium for Windows,
  `ocode` in a WSL terminal must open it; with `--wsl-editor linux`, `wsl`
  needs `WSLg yes` and the editor must start from a WSL terminal (`codium .`).
- **Windows launcher not installed** → `interop no` in `ocdoctor`: see the
  interop item above, enable `[interop]` in `/etc/wsl.conf`, or copy
  `~/.local/share/open-codev/wsl-launcher` to Windows and run
  `install-shortcut.ps1`.
- **"OpenCode … is too old"** / **"V2 permissions are not supported by
  OpenCode V1"** → upgrade with `curl -fsSL https://opencode.ai/v2/install | bash`
  (or answer `y` in `./install.sh`), then re-run `./install.sh`.
- **Shop: "open-coDEV repository not found"** → re-run `./install.sh` from
  the clone (it saves the path in `~/.config/opencode/open-codev.repo`), or set
  `openCodev.repoPath`.
- **Python too old** → installer requires Python 3.10+.
- **`install.sh` dry-run** → `./install.sh --dry-run`; it must not write config.
- **Conflicting flags** → `--only-*` cannot be combined with `--with-*`/`--without-*`.
