<p align="center">
  <img src="docs/assets/banner.svg" alt="open-coDEV" width="100%">
</p>

<h1 align="center">open-coDEV</h1>

<p align="center">
  <strong>English</strong> · <a href="README.it.md">Italiano</a>
</p>

<p align="center">
  <a href="https://github.com/dexRand/open-coDEV/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/dexRand/open-coDEV/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-3fb950">
  <img alt="Platform: Linux, Windows (WSL)" src="https://img.shields.io/badge/platform-Linux%20%7C%20Windows%20(WSL)-1793d1?logo=linux&logoColor=white">
  <img alt="Editor: Code-OSS / VSCodium" src="https://img.shields.io/badge/editor-Code--OSS%20%2F%20VSCodium-007ACC">
  <img alt="OpenCode 2" src="https://img.shields.io/badge/OpenCode-2-0ea5e9">
  <img alt="Python 3.10+" src="https://img.shields.io/badge/python-3.10%2B-3776AB?logo=python&logoColor=white">
</p>

<p align="center">
  A reproducible <strong>Code - OSS / VSCodium + OpenCode</strong> setup for <strong>C</strong> and <strong>Python</strong>.<br>
  Right-sidebar chat · project-local debugger · curated skills.
</p>

---

## What it is

open-coDEV installs the same development stack on every machine:

- **C** with clangd + CodeLLDB; **Python** with uv, Ruff, BasedPyright, and a
  project-local `debugpy` debugger — no Pylance, no `ms-python.python`.
- **Optional packs**: Rust, Go, Bash, Markdown, and Java, from the Shop or with
  `./install.sh --with-lang rust,go,bash,markdown`; see [Languages](docs/LANGUAGES.md).
- **OpenCode** in the right sidebar, with a light native chat (the official web UI
  is [optional](docs/OPENCODE.md#modes)) and the same config as the CLI.
- **Curated skills**, plus the ones you [import](docs/SHOP.md#import-a-skill) from
  any repository or folder.
- **MCP servers** from the catalog or [imported](docs/SHOP.md#import-an-mcp-server)
  from a GitHub repository, JSON, a URL, or a command, and configured from the Shop;
  none enabled by default, on/off at runtime.
- **Secrets in `secrets.env` (600)** and guardrails for the agent; see [Privacy](docs/PRIVACY.md).
- **User-space dependencies** for MCPs (Node and kubectl with checksums, Playwright)
  and `ocdeps` updates.

## Quick start

> **TL;DR — Arch Linux**
>
> ```bash
> sudo pacman -S --needed code base-devel gcc clang gdb make git curl python uv
> curl -fsSL https://opencode.ai/v2/install | bash
> opencode auth login
> git clone -b stable https://github.com/dexRand/open-coDEV.git ~/open-coDEV
> cd ~/open-coDEV
> ./install.sh
> ```

> **TL;DR — Windows (WSL)**
>
> 1. In PowerShell as administrator, install WSL with Ubuntu, then restart
>    and create the Linux user:
>
>    ```powershell
>    wsl --install -d Ubuntu
>    ```
>
> 2. In the Ubuntu terminal, install the toolchain and OpenCode 2:
>
>    ```bash
>    sudo apt update && sudo apt install -y build-essential clang clangd gdb make git curl python3 libatomic1
>    curl -LsSf https://astral.sh/uv/install.sh | sh
>    curl -fsSL https://opencode.ai/v2/install | bash
>    ```
>
> 3. Open a new Ubuntu terminal, then:
>
>    ```bash
>    opencode auth login
>    git clone -b stable https://github.com/dexRand/open-coDEV.git ~/open-coDEV
>    cd ~/open-coDEV
>    ./install.sh --with-wsl-launcher
>    ```
>
> The installer sets up **VSCodium for Windows** (with winget, after asking)
> and the *Open Remote - WSL* extension: the window is a normal Windows window,
> while extensions, terminal, and OpenCode run in Ubuntu. Open it from the
> **open-coDEV** shortcut on the Windows Desktop or Start Menu (drag a folder
> onto it to open that folder; right-click it to pin it to the taskbar), or with `ocode [folder]` in Ubuntu. Details:
> **[Install → WSL](docs/INSTALL.md#wsl)**.

Other distros, flags, and requirements: **[Install](docs/INSTALL.md)**.

Reopen **all** editor windows (Code - OSS or VSCodium) after the installer. Then verify:

```bash
ocdoctor
```

It checks extensions, MCPs, secrets, dependencies, and the service. The full
checklist is in **[Install](docs/INSTALL.md)**.

## Documentation

| Document | Content |
|---|---|
| [Install](docs/INSTALL.md) | prerequisites, flags, what gets installed, shell, secrets |
| [Architecture](docs/ARCHITECTURE.md) | components, process model, diagrams |
| [Languages](docs/LANGUAGES.md) | C, Python, Rust, Go, Bash, Markdown, Java, projects, snippets, debug |
| [OpenCode](docs/OPENCODE.md) | chat, permissions, skills, stop server |
| [MCP](docs/MCP.md) | catalog, auto dependencies, Playwright, runtime toggle |
| [Shop](docs/SHOP.md) | catalog webview for languages, MCPs, skills |
| [Plugins](docs/PLUGINS.md) | bundles such as Mechanus (skill + agents) |
| [Dependencies](docs/DEPENDENCIES.md) | Node/kubectl/Playwright install, updates, audit |
| [Privacy](docs/PRIVACY.md) | telemetry, secrets, network behavior |
| [Troubleshooting](docs/TROUBLESHOOTING.md) | common failures and fixes |
| [Development](docs/DEVELOPMENT.md) | tests, CI, repo structure, contributing |
| [Release](docs/RELEASE.md) | versioning, release checklist, tags |
| [Roadmap](docs/ROADMAP.md) | done, next, ideas |

## Status

Phase 1 (languages, skills, shell/secrets, Python debugger), Phase 2 (MCP,
runtime toggle, dependency management), MCP smoke tests, the open-coDEV Shop
(catalogs, Languages/MCP/Skills actions), self-update, and the `v0.5.1`
release are implemented. See [Roadmap](docs/ROADMAP.md).

## License

MIT — see [`LICENSE`](LICENSE).
