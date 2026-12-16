# Install

## Requirements

- Linux: Arch, Debian/Ubuntu, Fedora, openSUSE, Alpine
- **Code - OSS**, **VSCodium**, or **VS Code** already installed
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
sudo apt update && sudo apt install -y build-essential gcc clang clangd gdb make git curl python3
curl -LsSf https://astral.sh/uv/install.sh | sh
```

**Fedora**

```bash
sudo dnf install -y gcc gcc-c++ clang clang-tools-extra gdb make git curl python3
curl -LsSf https://astral.sh/uv/install.sh | sh
```

**openSUSE**

```bash
sudo zypper install -y gcc gcc-c++ clang clang-tools gdb make git curl python3
curl -LsSf https://astral.sh/uv/install.sh | sh
```

**Alpine**

```bash
sudo apk add build-base gcc clang clang-extra-tools gdb make git curl python3
curl -LsSf https://astral.sh/uv/install.sh | sh
```

> `clangd` package names: Arch `clang`, Debian/Ubuntu `clangd`, Fedora
> `clang-tools-extra`, openSUSE `clang-tools`, Alpine `clang-extra-tools`.

## OpenCode CLI

```bash
curl -fsSL https://opencode.ai/install | bash
opencode --version
opencode auth login
```

`opencode auth login` is the only interactive step: it connects the model
provider you want to use.

MCP token prompts show the pasted value by default, so you can verify the paste.
Use `--hide-secrets` if someone may be looking at the screen.

## Install the setup

```bash
git clone https://github.com/dexRand/open-coDEV.git ~/open-coDEV
cd ~/open-coDEV
./install.sh
```

Default: **C + Python**, curated skills, no MCPs.

If the editor command is different:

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

### Shell and other options

| Flag | Behavior |
|---|---|
| `--shell <auto\|all\|bash\|zsh\|fish\|none>` | Where to install the `secrets.env` loader |
| `--skip-shell` | Do not touch shell files |
| `--skip-extensions` | Skip marketplace and local extensions |
| `--with-system-deps` | Offer to install gcc/clang/gdb/make/uv with `sudo` |
| `--with-wsl-launcher` | Generate the Windows `.cmd` + shortcut script |
| `--wsl-distro <name>` | WSL distro name (default: `$WSL_DISTRO_NAME` or `Ubuntu`) |
| `--dry-run` | Show what it would do, without writing |
| `-h`, `--help` | Show help |

### Examples

```bash
./install.sh --only-lang python
./install.sh --with-lang java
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

Optional with `--with-wsl-launcher`: a Windows `.cmd` + PowerShell shortcut
script under `~/.local/share/open-codev/wsl-launcher/`.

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
ocsecrets list                         # names and set/not set, no values
ocsecrets check CONTEXT7_API_KEY       # masked preview
ocsecrets set CONTEXT7_API_KEY         # visible input; --hide to hide
ocsecrets unset CONTEXT7_API_KEY
```

The file must **never** go into the repo. After a change:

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
| `Ctrl+Alt+M` | Toggle all MCPs of the chat server |
| `F6` | Run (C compile+run, Python) |
| `F5` | Debug (C LLDB, Python debugpy) |
| `Ctrl+Shift+B` | Build / `uv sync` |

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
ocsmoke                                  # harmless tool call per enabled MCP
ocsmoke --no-network                     # skip network MCPs
ocdoctor --prune-backups 10             # keep newest 10 backups per file
ocdoctor --prune-backups 10 --dry-run   # only list what would be removed
```

For a manual check:

```bash
code-oss --list-extensions | grep -E 'local.opencode|clangd|code-runner|ruff|basedpyright'
opencode mcp list
ocdeps status
```

Expected: three `local.opencode-*` extensions, the C/Python extensions, no MCP
enabled by default (unless you selected one), and no managed dependency until
you enable an MCP that needs it.

## Update

```bash
ocupdate --check       # report only; exit 1 if an update exists
ocupdate --dry-run     # show pull/install commands
ocupdate               # fetch + ff-only pull + rerun install.sh
ocupdate -- --with-mcp context7   # override saved install flags
```

`ocupdate` refuses a dirty working tree unless `--force`, never pushes or
force-resets, and reruns `install.sh` with the flags saved in
`~/.config/opencode/install.args`. After updating, `ocdeps check` is still
available for user-space dependencies.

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
- the installed `local.opencode-*` extensions
- MCP wrappers, `mcp-managed.json`, and the managed MCP entries in
  `opencode.jsonc`
- the `/permissions*` commands, installed skills, and the
  `ocmcp`/`ocdeps`/`ocsecrets`/`ocdoctor` commands
- default guardrails, only when they still match the shipped template

Kept by default:

- `secrets.env`
- user-space Node/kubectl/Playwright in `~/.local/share/open-codev`
- `settings.json`, `keybindings.json`, snippets, projects, and config backups
- marketplace extensions

`--remove-extensions` also removes the marketplace extensions from
`extensions.txt` and the language packs. `--purge` also deletes `secrets.env`
and `~/.local/share/open-codev`; the Playwright browser cache is kept.

## Code - OSS or VSCodium?

**Code - OSS** is the source project, not a universal package:

- **Arch**: the `code` package is Code - OSS (provides `code-oss` and `code`)
- **Debian/Ubuntu/Fedora/openSUSE/Alpine**: use **VSCodium** from
  <https://vscodium.com> (Open VSX) or VS Code (`code`)
- **Windows/macOS**: VSCodium or VS Code; for open-coDEV use **WSL** (see below)

```bash
EDITOR_CLI=codium ./install.sh
```

## WSL

Run the installer **inside the WSL distro**, with Code - OSS or VSCodium
installed there. Then generate a Windows launcher:

```bash
./install.sh --with-wsl-launcher --wsl-distro Ubuntu
```

`--wsl-distro` is optional inside WSL: it defaults to `$WSL_DISTRO_NAME`.
Outside WSL it defaults to `Ubuntu`; use the real name from `wsl.exe -l -q`.

The generator writes:

```text
~/.local/share/open-codev/wsl-launcher/
  open-coDEV.cmd
  install-shortcut.ps1
  README.txt
```

Copy the folder to Windows (for example to the Desktop), double-click
`open-coDEV.cmd`, then run `install-shortcut.ps1` to create Desktop and Start
Menu shortcuts. Drag a Windows folder onto the shortcut to open it in WSL. The
folder lives at `~/.local/share/open-codev/wsl-launcher` inside WSL.

Requirements: Windows 11 with WSLg (or Windows 10 with an X server), the distro
name must match `wsl.exe -l -q`, and `code-oss`/`codium` must exist inside WSL.
There is no native Windows installer.

## Next

- [Languages](LANGUAGES.md)
- [OpenCode](OPENCODE.md)
- [MCP](MCP.md)
- [Dependencies](DEPENDENCIES.md)
- [Privacy](PRIVACY.md)
