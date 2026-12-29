# Install

## Requirements

- Linux: Arch, Debian/Ubuntu, Fedora, openSUSE, Alpine
- **Code - OSS**, **VSCodium**, or **VS Code** already installed (on [WSL](#wsl)
  the installer offers VSCodium for Windows)
- `git`, `curl`, Python 3.10+ for the installer
- network access for extensions, skills, and optional MCP dependencies

Install the compiler toolchain and `uv` for your distro, or let
`--with-system-deps` offer the packages (see below).

**Arch**

```bash
sudo pacman -S --needed base-devel gcc clang gdb make git curl python uv
```

**Debian / Ubuntu**

```bash
sudo apt update && sudo apt install -y build-essential gcc clang clangd gdb make git curl python3 libatomic1
curl -LsSf https://astral.sh/uv/install.sh | sh
```

**Fedora**

```bash
sudo dnf install -y gcc gcc-c++ clang clang-tools-extra gdb make git curl python3 libatomic
curl -LsSf https://astral.sh/uv/install.sh | sh
```

**openSUSE**

```bash
sudo zypper install -y gcc gcc-c++ clang clang-tools gdb make git curl python3 libatomic1
curl -LsSf https://astral.sh/uv/install.sh | sh
```

**Alpine**

```bash
sudo apk add build-base gcc clang clang-extra-tools gdb make git curl python3 libatomic
curl -LsSf https://astral.sh/uv/install.sh | sh
```

> `libatomic` is needed by the user-space Node that MCPs and Node-based skills
> use (on Arch it comes with `gcc-libs`). Without it the installer uses the previous
> Node LTS, which does not need it.
>
> `clangd` package names: Arch `clang`, Debian/Ubuntu `clangd`, Fedora
> `clang-tools-extra`, openSUSE `clang-tools`, Alpine `clang-extra-tools`.

## OpenCode CLI

```bash
curl -fsSL https://opencode.ai/v2/install | bash
opencode --version
opencode auth login
```

open-coDEV needs **OpenCode 2** (`opencode --version` must print 2.x):
`https://opencode.ai/install` without `/v2` still installs 1.x, which rejects
the V2 permissions open-coDEV writes. If `install.sh` finds OpenCode 1.x, it
stops before writing anything and offers the upgrade: it keeps a copy of the
old binary (`~/.opencode/bin/opencode-<version>.bak`) and runs the official v2
script. With `--non-interactive` or without a TTY it only prints the command.

`opencode auth login` is the only interactive step: it connects the model
provider you want to use.

MCP token prompts show the pasted value by default, so you can verify the paste.
Use `--hide-secrets` if someone may be looking at the screen.

## Install the setup

```bash
git clone -b stable https://github.com/dexRand/open-coDEV.git ~/open-coDEV
cd ~/open-coDEV
./install.sh
```

`-b stable` installs the last release; without it you follow every change (see
[Update](#update)).

Default: **C + Python**, curated skills, no MCPs.

The installer uses the first editor it finds among `code-oss`, `codium`, and
`code`. Inside WSL it uses VSCodium for Windows instead, and `EDITOR_CLI` selects a
Linux editor ([WSL](#wsl)). To pick one explicitly:

```bash
EDITOR_CLI=code ./install.sh     # VS Code
EDITOR_CLI=codium ./install.sh   # VSCodium
```

## Flags

### Languages

| Flag | Behavior |
|---|---|
| `--with-lang <list\|all>` | Add packs to the default (`c,python`) |
| `--without-lang <list>` | Exclude packs from the default |
| `--only-lang <list>` | Install only the listed packs |
| `--list-langs` | Show packs, extensions, and prerequisites |

### Skills

| Flag | Behavior |
|---|---|
| `--with-skill <list\|all>` | Add skills to the default set |
| `--without-skill <list>` | Exclude skills from the default set |
| `--only-skill <list>` | Install only the listed skills |
| `--list-skills` | Show the skill catalog |
| `--skip-skills` | Do not install skills |

To add skills from other sources, see [Import a skill](SHOP.md#import-a-skill).
Imported skills are listed by `--list-skills` and accepted by these flags.

### MCP

| Flag | Behavior |
|---|---|
| `--with-mcp <list\|all>` | Add MCPs to the managed set |
| `--without-mcp <list>` | Remove managed MCPs |
| `--only-mcp <list>` | Install exactly the listed MCPs |
| `--mcp-only` | Only apply MCP config changes (used by the Shop) |
| `--list-mcp` | Show the MCP catalog and prerequisites |
| `--browser <chromium\|firefox\|webkit>` | Browser for the `browser` MCP (default `chromium`) |
| `--no-deps` | Do not auto-install Node/kubectl/Playwright browser |
| `--non-interactive` | Do not prompt for MCP tokens; skip what is missing |
| `--hide-secrets` | Hide MCP token input (default: visible) |
| `--replace-secrets` | Prompt again even if a token is already saved |

To add servers from other sources, see
[Import an MCP server](SHOP.md#import-an-mcp-server). `--list-mcp` lists the imported
ones and these flags accept them.

### Shell and other options

| Flag | Behavior |
|---|---|
| `--shell <auto\|all\|bash\|zsh\|fish\|none>` | Where to install the `secrets.env` loader |
| `--skip-shell` | Do not touch shell files |
| `--skip-extensions` | Skip marketplace and local extensions |
| `--with-system-deps` | Offer to install gcc/clang/gdb/make/uv and the tools of the selected packs with `sudo` |
| `--with-wsl-launcher` | Generate the Windows `.cmd` launcher; inside WSL also install it with Desktop/Start Menu shortcuts |
| `--wsl-distro <name>` | WSL distro name (default: `$WSL_DISTRO_NAME` or `Ubuntu`) |
| `--wsl-editor <windows\|linux>` | Inside WSL: VSCodium for Windows + Open Remote - WSL (default), or a Linux editor shown through WSLg ([WSL](#wsl)) |
| `--dry-run` | Show what it would do, without writing |
| `-h`, `--help` | Show help |

### Examples

```bash
./install.sh --only-lang python
./install.sh --with-lang java
./install.sh --with-lang rust,go,bash,markdown
./install.sh --without-lang c
./install.sh --without-skill caveman
./install.sh --only-skill find-skills
./install.sh --with-mcp filesystem
./install.sh --with-mcp browser --browser firefox
./install.sh --shell bash
./install.sh --with-wsl-launcher --wsl-distro Ubuntu
./install.sh --dry-run
```

## System packages

`--with-system-deps` is opt-in:

```bash
./install.sh --with-system-deps
./install.sh --with-system-deps --dry-run
```

It detects the package manager, prints the exact command, and asks for
confirmation before running `sudo`. It never removes packages. With
`--non-interactive`, or without a TTY, it only prints the commands and skips the
installation. `uv` is installed with the official user-space script when the
distro package is not used.

## What gets installed

### Base

- quality-of-life extensions + **Code Runner**
- OpenCode keybindings
- C and Python snippets
- `telemetry.telemetryLevel: "off"`, `chat.disableAIFeatures: true`
- dark theme (`Default Dark Modern`) only if you have not chosen a theme
  (`settings.defaults.json`; your choice is kept on every re-install)
- local extensions:
  - `local.opencode-chat` — web UI in the right sidebar, MCP on/off, stop server
  - `local.opencode-add-to-chat` — selection → chat + C/Python CodeLens
  - `local.opencode-python-debug` — `open-codev-python` debug adapter
  - `local.open-codev-shop` — catalog webview; Languages/MCP/Skills actions
- OpenCode commands `/permissions`, `/permissions/auto`, `/permissions/guarded`
- guardrails/auto agent in `~/.config/opencode/opencode.jsonc` (with backup)
- `~/.config/opencode/secrets.env` (600) if missing
- `secrets.env` loader for bash/zsh/fish
- curated OpenCode skills

Optional with `--with-wsl-launcher`: a Windows `.cmd` launcher and PowerShell
shortcut scripts under `~/.local/share/open-codev/wsl-launcher/`; inside WSL
also `%LOCALAPPDATA%\open-coDEV` and an `open-coDEV` shortcut on the Desktop and
in the Start Menu (see [WSL](#wsl)).

### C pack

- `llvm-vs-code-extensions.vscode-clangd`
- `vadimcn.vscode-lldb`
- clangd + Code Runner C settings
- `main`, `mainargs`, `printf`, `for` snippets
- template with `main.c`, `.vscode/`, `build/`

### Python pack

- **no Pylance, no `ms-python.python`**
- `charliermarsh.ruff`
- `detachhead.basedpyright`
- `tamasfe.even-better-toml`
- debug through the local `open-codev-python` extension using the project's
  `.venv` and `debugpy`

### Rust, Go, Bash, and Markdown packs (optional)

Extensions, tools, and templates: [Languages](LANGUAGES.md#rust-optional).

### Java pack (optional)

Only with `--with-lang java`: Java/Spring extensions, no template.

## Shell and secrets

`install.sh` creates `~/.config/opencode/secrets.env` with `600` permissions if
missing:

```bash
install -m 600 dotfiles/opencode-secrets.env.example ~/.config/opencode/secrets.env
$EDITOR ~/.config/opencode/secrets.env
```

Main variables: `GITHUB_PERSONAL_ACCESS_TOKEN`, `CONTEXT7_API_KEY`,
`PROXMOX_MCP_CONFIG`, `KUBECONFIG`, `OPENCODE_MCP_FS_DIRS`, `DISABLE_TELEMETRY=1`.

Use the helper instead of editing the file by hand:

```bash
ocsecrets list                         # names, set/not set, masked preview
ocsecrets check CONTEXT7_API_KEY       # masked preview
ocsecrets set CONTEXT7_API_KEY         # visible input; --hide to hide
ocsecrets unset CONTEXT7_API_KEY
```

The file must **never** go into the repo. After a change restart the chat server
(`Srv off`, then `↻`). For the terminal, open a new one (it reloads the file) and
restart the background service:

```bash
opencode service restart
```

Installed loaders:

- bash: managed block in `~/.bashrc` (colors, prompt, secrets)
- zsh: block in `~/.zshrc`
- fish: `~/.config/fish/conf.d/open-coDEV.fish`

The blocks are idempotent and replaced on every `install.sh`. Secrets are
loaded only in interactive shells. The installer runs `bash -n`, `zsh -n`, and
`fish -n` before touching shell files.

## Reopen the editor

Close **all** windows and reopen. *Developer: Reload Window* is not enough for
layout/webview changes.

| Key | Action |
|---|---|
| `Ctrl+Alt+O` | Open/focus the OpenCode chat |
| `Ctrl+Alt+S` | Send selection to chat |
| `Ctrl+Alt+X` | Stop active session |
| `Ctrl+Alt+M` | Choose which MCPs of the chat server stay connected |
| `F6` | Run (C, Python, Rust, Go, Bash projects) |
| `F5` | Debug (LLDB for C/Rust, debugpy, Delve, bashdb) |
| `Ctrl+Shift+B` | Build / `uv sync` / ShellCheck |

## Verify

```bash
ocdoctor
```

Expected: `result: healthy`. The command checks OpenCode, the config and
guardrails, secrets permissions, the chat service, MCP handshakes, the GitHub
token (verified against the API, never printed), user-space dependencies, local
extensions, skills, and the C/Python toolchain.

Flags:

```bash
ocdoctor --strict       # warnings become failures (CI/cron)
ocdoctor --json         # machine-readable output
ocdoctor --no-network   # skip GitHub token verification
ocsmoke                                  # harmless tool call per enabled MCP that has a test
ocsmoke --no-network                     # skip network MCPs
ocdoctor --prune-backups 10             # keep newest 10 backups per file
ocdoctor --prune-backups 10 --dry-run   # only list what would be removed
```

For a manual check:

```bash
# or codium / code; on WSL use ocdoctor
code-oss --list-extensions | grep -E 'local.open|clangd|code-runner|ruff|basedpyright'
opencode mcp list
ocdeps status
```

Expected: four `local.*` extensions (chat, add-to-chat, python-debug, Shop), the C/Python extensions, no MCP
enabled by default (unless you selected one), and no managed dependency until
you enable an MCP that needs it.

## Update

```bash
ocupdate --check       # report only; exit 1 if an update exists
ocupdate --dry-run     # show pull/install commands
ocupdate               # fetch + ff-only pull + rerun install.sh
ocupdate -- --with-mcp context7   # override saved install flags
ocupdate --channel stable         # only releases (or: latest, every change)
```

There are two channels, and each is a branch: **stable** moves only when a release is
published, **latest** (`main`) with every change. The skills are pinned in both. From 0.4.0 or earlier there is no `--channel` yet: run
`git pull && ./install.sh` once in the folder of open-coDEV, then choose. Changing
channel installs that version, so going to stable can bring you back to an older one. You can
also change it in the Shop, under the title.

`ocupdate` refuses a dirty working tree unless `--force`, never pushes or
force-resets, and reruns `install.sh` with the flags saved in
`~/.config/opencode/install.args`. After updating, `ocdeps check` is still
available for user-space dependencies. If you installed with `EDITOR_CLI`, the update
keeps that editor; `EDITOR_CLI=codium ocupdate` changes it. If an install fails after
the download, `ocupdate --check` keeps reporting the update until it succeeds.

What is already in place is left alone: skills at the pinned version with intact files
(damaged ones are put back), and Windows shortcuts that have not changed.

Manual fallback:

```bash
cd ~/open-coDEV
git pull --ff-only
./install.sh
ocdeps check
```

## Uninstall

Stop the chat server first (`Srv off` or `opencode service stop`), then:

```bash
./install.sh --uninstall --dry-run   # show what would be removed
./install.sh --uninstall             # remove the integration
./install.sh --uninstall --remove-extensions
./install.sh --uninstall --purge
```

Default removal:

- the `open-coDEV` blocks in `~/.bashrc` and `~/.zshrc`, and the fish loader
- the installed `local.opencode-*` and `local.open-codev-shop` extensions
- MCP wrappers, `mcp-managed.json`, and the managed MCP entries in
  `opencode.jsonc`
- installed plugin bundle agents and their entries and `default_agent` in
  `opencode.jsonc` (previous values are restored, agent folders are removed,
  and `~/.config/opencode/agents` is removed only when empty); `--dry-run` lists
  each plugin it would remove
- the `/permissions*` commands, installed skills, and the
  `ocmcp`/`ocdeps`/`ocsecrets`/`ocdoctor`/`ocsmoke`/`ocupdate`/`ocode` commands
- the saved Windows editor state `~/.config/opencode/wsl-editor.json` (inside
  WSL only, and only after looking up the Windows editor)
- default guardrails, only when they still match the shipped template

Kept by default:

- `secrets.env`
- `skills.user.json` and `mcp.user.json`, the lists of your imported skills and MCP
  servers
- user-space Node/kubectl/Playwright in `~/.local/share/open-codev`
- `settings.json`, `keybindings.json`, snippets, projects, and config backups
- marketplace extensions

`--remove-extensions` also removes the marketplace extensions from
`extensions.txt` and the language packs. `--purge` also deletes `secrets.env`,
`skills.user.json`, `mcp.user.json`, and `~/.local/share/open-codev`; the Playwright browser cache
is kept.

## Code - OSS or VSCodium?

**Code - OSS** is the source project, not a universal package:

- **Arch**: the `code` package is Code - OSS (provides `code-oss` and `code`)
- **Debian/Ubuntu/Fedora/openSUSE/Alpine**: use **VSCodium** from
  <https://vscodium.com> (Open VSX) or VS Code (`code`)
- **Windows/macOS**: for open-coDEV on Windows use **WSL** (see below): the
  installer sets up VSCodium for Windows with Open Remote - WSL

```bash
EDITOR_CLI=codium ./install.sh
```

## WSL

open-coDEV runs **inside the WSL distro**. By default the editor is
**VSCodium for Windows** with the
[Open Remote - WSL](https://open-vsx.org/extension/jeanp413/open-remote-wsl)
extension: the window is a normal Windows window, while the extensions, the
terminal, the debugger, and OpenCode run in the distro (the "WSL server").

Why not a Linux editor shown through WSLg? Under WSLg an Electron editor with
the custom title bar cannot maximize or restore correctly: since Electron 43
(electron/electron#52012) a maximized frameless window keeps its 32 px shadow,
and WSLg shows it, so the content moves right/down, the close button goes off
screen, and the mouse no longer matches what is drawn
([microsoft/wslg#1015](https://github.com/microsoft/wslg/issues/1015),
open-coDEV issue #16). The native title bar avoids it but looks out of place.

Requirements: Windows 11 (or Windows 10 with WSL from the Microsoft Store) and
WSL interop (on by default). Then, inside WSL:

```bash
./install.sh --with-wsl-launcher
```

The installer:

- finds VSCodium for Windows (`%LOCALAPPDATA%\Programs\VSCodium` or
  `%ProgramFiles%\VSCodium`); if it is missing it asks to install it with
  `winget install -e --id VSCodium.VSCodium --scope user` (per user, no admin;
  with `--non-interactive` it stops and prints that command)
- installs `jeanp413.open-remote-wsl` in VSCodium for Windows
- downloads the WSL server that matches that VSCodium
  (`~/.vscodium-server/bin/<commit>`), so the first connection does not fail
  with "Could not establish connection to WSL distro"
- installs the extensions in the WSL server (`~/.vscodium-server/extensions`)
  with its own CLI, and writes settings, keybindings, and snippets to the
  Windows profile (`%APPDATA%\VSCodium\User`). Settings of a Linux VSCodium or
  Code - OSS that the Windows profile does not have yet (chat UI, theme,
  fonts...) are copied over once; `window.*` keys are not
- saves the editor location in `~/.config/opencode/wsl-editor.json`

Open a WSL folder from:

- the **open-coDEV** shortcut (`--with-wsl-launcher`, see below);
- `ocode [folder]` in a WSL terminal (default: the current folder). Do not use
  `codium .` from WSL: the Windows `codium` would open the folder on the
  Windows side, without the WSL extensions;
- the command palette → `open-coDEV: Open Path (Windows or Linux)…` for a folder
  or file path from either side.

The editor's own *Open File* and *Open Folder* dialogs look for paths inside
Linux, so a Windows path typed there (e.g. `C:\Users\me\project`) does not open.
`open-coDEV: Open Path (Windows or Linux)…` converts it with `wslpath -u`
(Windows paths work only inside WSL) and opens the folder or file.

Before opening the window, `ocode` and the shortcut start the WSL server
themselves, in its own session and with the login `PATH`, and the extension
connects to it. Started by the extension instead, the server would belong to
the first window: closing that window would cut every other window off, and a
restart that takes more than 2.5 s makes the extension give up (empty OpenCode
panel). The shortcut keeps a hidden `wslg.exe` running while that server runs,
so WSL does not stop the distro under the editor. When VSCodium for Windows
updates, the next `ocode` or shortcut start downloads the matching WSL server
first. `ocdoctor` shows the editor in the `wsl` line and
checks the Windows editor, the WSL extension, and the server under
`extensions`.

### Linux editor (WSLg)

`--wsl-editor linux`, or an explicit `EDITOR_CLI`, keeps a Linux editor inside
the distro shown through WSLg, with the title bar limits above (use
`"window.titleBarStyle": "native"` if maximize matters). On Ubuntu/Debian
install VSCodium from its apt repository (see <https://vscodium.com/#install>):

```bash
wget -qO - https://gitlab.com/paulcarroty/vscodium-deb-rpm-repo/raw/master/pub.gpg \
  | gpg --dearmor | sudo dd of=/usr/share/keyrings/vscodium-archive-keyring.gpg
printf 'Types: deb\nURIs: https://download.vscodium.com/debs\nSuites: vscodium\nComponents: main\nArchitectures: amd64 arm64\nSigned-by: /usr/share/keyrings/vscodium-archive-keyring.gpg\n' \
  | sudo tee /etc/apt/sources.list.d/vscodium.sources
sudo apt update && sudo apt install codium
./install.sh --wsl-editor linux --with-wsl-launcher
```

The `.sources` file is for Ubuntu 24.04+ / Debian 13+; older releases use the
one-line `vscodium.list` shown on <https://vscodium.com/#install>.

In this mode the installer runs the editor through WSLg and picks the Linux
editor (`code-oss`, `codium`, or `code`), ignoring the Windows VS Code that WSL
puts in `PATH` (`/mnt/c/.../code`), which cannot read the Linux settings and
extensions; with `EDITOR_CLI=code` it stops with an error. Before each start the
launcher shrinks a saved window that WSLg cannot maximize
(`open-codev-wsl-window.py`).

Switching from the Windows editor removes the stale
`~/.config/opencode/wsl-editor.json` (a dry-run keeps it), so `ocdoctor` checks
the Linux editor and its extensions. If you still open the Windows editor, the
Shop extension in that window can no longer find the Windows profile and writes
its settings to the WSL server folder instead; run `./install.sh` again in
Windows mode to restore the file.

### Windows shortcut

With `--with-wsl-launcher`, inside WSL the installer:

- checks the distro against `wsl.exe -l -q` (default: `$WSL_DISTRO_NAME`;
  override with `--wsl-distro NAME`)
- writes `open-coDEV.cmd`, `install-shortcut.ps1`, `uninstall-shortcut.ps1`,
  and `README.txt` to `%LOCALAPPDATA%\open-coDEV`
- creates an `open-coDEV` shortcut on the Desktop and in the Start Menu

Right-click the shortcut and choose **Pin to taskbar** to keep it there. A pinned
plain VSCodium opens a Windows-only window, without the Shop, the chat, and the
other open-coDEV extensions: the right window shows `WSL: <distro>` at the bottom
left. Open the shortcut to open the WSL home. Drag a Windows folder onto it to open
that folder. The launcher uses `wslg.exe` (no console window), or `wsl.exe`
when `wslg.exe` is missing, passes the folder with `--cd`, and runs from an
interactive login shell, so `PATH` (`opencode`, `uv`, …) matches a WSL
terminal. With VSCodium for Windows it runs `ocode`'s helper, which has
Windows start the editor (`Start-Process`). Windows cannot pass folder names
that contain `%` to a `.cmd` file.

A copy is always generated in `~/.local/share/open-codev/wsl-launcher/`. Outside
WSL (or without interop) copy that folder to Windows yourself and run
`install-shortcut.ps1`. `./install.sh --uninstall` inside WSL removes the
shortcuts that point to the launcher and the `%LOCALAPPDATA%\open-coDEV` folder,
and the open-coDEV extensions from the WSL server. VSCodium for Windows and
Open Remote - WSL stay installed: remove them from Windows if you want.

### WSL interop

Windows programs start from WSL through the `WSLInterop` binfmt handler. With
systemd, `systemd-binfmt` can drop it (microsoft/WSL#8843), so `ocdoctor`
shows `interop no`. Inside WSL with systemd the installer offers (with sudo
confirmation) to write `/etc/binfmt.d/WSLInterop.conf` with
`:WSLInterop:M::MZ::/init:PF` and restart `systemd-binfmt`; by hand:

```bash
echo ':WSLInterop:M::MZ::/init:PF' | sudo tee /etc/binfmt.d/WSLInterop.conf
sudo systemctl restart systemd-binfmt
```

Without systemd, `wsl --shutdown` from Windows and a new WSL terminal restore
it.

## Next

- [Languages](LANGUAGES.md)
- [OpenCode](OPENCODE.md)
- [MCP](MCP.md)
- [Dependencies](DEPENDENCIES.md)
- [Privacy](PRIVACY.md)
