# Development

## Tests

```bash
make test
```

`make test` runs `scripts/test.sh`:

- `bash -n`, `zsh -n`, `fish -n` on shell snippets
- `shellcheck` and `ruff` when installed
- Python syntax checks
- JSON / JSONC validation
- `./install.sh --list-langs`, `--list-skills`, `--list-mcp`
- MCP dry-run does not write the config
- dry-run installs in a temporary `HOME`
- expected error on conflicting flags
- `ocdeps status` with no lock
- `ocdoctor --json` against an empty temporary `HOME`
- backup retention: dry-run, per-file keep count, non-matching files preserved
- Shop catalogs: `--check`, duplicate id detection, missing manifest detection
- Shop webview: JS syntax, CSP, no remote URLs, action/secret contract
- MCP smoke tests with a fake stdio server: ok, failure, `--no-network`, and
  browser wrapper `--browser chromium`
- `ocupdate` against a temporary git repo: dirty refusal, `--check`, `--dry-run`,
  ff-only pull, and saved install flags
- `apply_lang.py`: apply/check/remove C+Python, shared `code-runner.executorMap`,
  modified settings and snippets preserved
- uninstall cleanup in a temporary `HOME` (shell block, MCP, skills, extensions,
  secrets kept, `--purge`)
- WSL launcher generation in a temporary `HOME` (CRLF, distro/editor, shortcut
  scripts); install/uninstall on Windows with fake `powershell.exe`, `wslpath`,
  and `wsl.exe`; unknown distro refused
- editor detection (`codium` picked when `code-oss` is missing); inside WSL a
  Windows editor under `/mnt/<drive>` is refused (only where `/mnt` is
  writable, so not in CI). Tests export `OPEN_CODEV_WSL=0`; WSL cases set it to
  `1`
- chat extension: `scripts/test_chat_extension.js` with Node (or the editor's
  Electron via `ELECTRON_RUN_AS_NODE=1`): MCP switches, remembered choice,
  `Ctrl+Alt+M` checklist, `Srv off` + background service
- optional packs: settings/snippets, missing-tool hints, Rust/Go/Bash project
  templates with fake toolchains
- imports: `scripts/test_skill_import.py`, `scripts/test_mcp_import.py`, and
  `scripts/test_shop_extension.js` (Shop, with Node)
- WSL editor setup: VSCodium for Windows with fake `winget.exe` and interop
- executable bits of scripts (ruff checks them too, but not on WSL)
- `--with-system-deps --dry-run` with `gcc` hidden; no `sudo`, no writes
- `--mcp-only --dry-run` writes no config; `install_mcp.py list --json`;
  `secrets.py set --stdin`
- `install_skills.py remove` dry-run and real removal; user-added skills kept
- plugin bundle install/remove: agent files copied, config agents merged, system
  paths rewritten, and previous config restored on removal

The same script runs in GitHub Actions (`.github/workflows/ci.yml`) on every
push and pull request: an Ubuntu job plus a container matrix for Debian
(`debian:bookworm`) and Fedora (`fedora:latest`). Each distro job installs its
own `git`, Python, fish, zsh, shellcheck, and pinned Ruff before running
`./scripts/test.sh`.

## Make targets

```bash
make install      # ./install.sh
make dry-run      # ./install.sh --dry-run
make list         # langs, skills, MCP
make doctor       # ocdoctor
make smoke        # ocsmoke
make update-check # ocupdate --check
make deps-status  # ocdeps status
make deps-check   # ocdeps check --strict
make deps-update  # ocdeps update
make deps-audit   # ocdeps audit
```

## Repo structure

```text
open-coDEV/
├── install.sh                  # bootstrap: flags, merge, shell, skills, MCP
├── extensions.txt              # base extensions
├── settings.template.json      # base settings (deep merge, template wins)
├── settings.defaults.json      # defaults applied only when the user has no value
├── keybindings.json
├── Makefile
├── LICENSE
├── CONTRIBUTING.md
├── SECURITY.md
├── CHANGELOG.md
├── .github/workflows/ci.yml
├── languages/
│   ├── c/                      # clangd + LLDB + snippets + template
│   ├── python/                 # uv + Ruff + BasedPyright + snippets + template
│   ├── rust/ go/ bash/         # optional packs with template
│   ├── markdown/               # optional pack, no template
│   └── java/                   # optional Java/Spring pack
├── scripts/
│   ├── new-project.sh          # C/Python/Rust/Go/Bash project generator
│   ├── lang.py                 # pack/extension/settings resolver
│   ├── merge_settings.py       # deep settings merge
│   ├── install_skills.py       # pinned skill installer
│   ├── skill_import.py         # import and update of skills chosen by the user
│   ├── install_mcp.py          # MCP config/manifest manager
│   ├── mcp_import.py           # import and settings of MCP servers chosen by the user
│   ├── oc_lib.py               # shared helpers (JSONC, atomic writes, missing tools)
│   ├── *_setup.py              # Shop setup: Proxmox, search-skills keys, Mechanus models
│   ├── install_deps.py         # Node/kubectl/Playwright installer
│   ├── deps.py                 # ocdeps status/check/update/audit
│   ├── ocdeps                  # dependency command wrapper
│   ├── secrets.py              # ocsecrets implementation
│   ├── ocsecrets               # secrets command wrapper
│   ├── doctor.py               # ocdoctor health checks
│   ├── ocdoctor                # health-check wrapper
│   ├── mcp_smoke.py            # tool-level MCP smoke tests
│   ├── ocsmoke                 # smoke-test wrapper
│   ├── update.py               # ocupdate implementation
│   ├── ocupdate                # self-update wrapper
│   ├── wsl_launcher.py         # Windows launcher: generate, install/uninstall via interop
│   ├── wsl_editor.py           # WSL: VSCodium for Windows + Open Remote - WSL (setup, server, ocode)
│   ├── wsl_window_fix.py       # WSL + Linux editor: shrink a saved window WSLg cannot maximize
│   ├── shop_catalog.py         # Shop catalog generator
│   ├── apply_lang.py           # single-pack settings/snippets apply/remove
│   ├── mcp-toggle.sh           # MCP on/off at runtime
│   ├── test_chat_extension.js  # chat extension test (stub vscode + fake server)
│   ├── test_shop_extension.js  # Shop extension test
│   ├── test_*_import.py        # skill and MCP import tests
│   └── test.sh                 # static + dry-run checks
├── mcp/
│   ├── catalog.json            # MCP catalog
│   └── bin/                    # wrappers + deps-env.sh
├── skills/catalog.json         # pinned skills, plugins, and licenses
├── local-extension/
│   ├── opencode-chat/          # native chat or web UI, per-server MCP switches, stop server
│   ├── opencode-add-to-chat/   # selection → chat + CodeLens
│   ├── opencode-python-debug/  # open-codev-python debug adapter
│   └── open-codev-shop/        # catalog webview + generated catalogs
├── dotfiles/
│   ├── opencode-privacy.jsonc  # guardrails, auto agent, hard denies
│   ├── opencode-commands/      # /permissions*
│   ├── shell/                  # bash/zsh/fish loaders
│   └── opencode-secrets.env.example
└── docs/
    ├── README.md               # documentation index
    ├── INSTALL.md
    ├── ARCHITECTURE.md
    ├── LANGUAGES.md
    ├── OPENCODE.md
    ├── MCP.md
    ├── SHOP.md
    ├── PLUGINS.md
    ├── DEPENDENCIES.md
    ├── PRIVACY.md
    ├── TROUBLESHOOTING.md
    ├── RELEASE.md
    ├── ROADMAP.md
    ├── HANDOFF.md
    └── PLAN-*.md
```

## Adding a language pack

1. Create `languages/<id>/language.json` + `settings.json` + optional
   `snippets/` and `template/`. `system` lists, per package manager, the
   `packages` (and an optional user `command`) that provide the `prerequisites`.
   Regenerate the Shop catalog with `python3 scripts/shop_catalog.py`.
2. Test with `./install.sh --only-lang <id> --dry-run`.
3. Test a real temp-HOME install.

See [CONTRIBUTING](../CONTRIBUTING.md) for the manifest shape.

## Adding a skill

Edit `skills/catalog.json` with a pinned commit, then test in a temp HOME:

```bash
./install.sh --only-skill <id> --dry-run
python3 scripts/shop_catalog.py   # regenerate the Shop catalog
```

No hooks or executables. Agent bundles use `"kind": "plugin"` (see
[Plugins](PLUGINS.md)); scripts are copied only with `"allow_scripts": true`.
Behavioral skills set `"autoinvoke": false`.

## Adding an MCP

1. Add metadata to `mcp/catalog.json`.
2. Add/extend the builder in `scripts/install_mcp.py`.
3. Put secret/prerequisite wrappers in `mcp/bin/`.
4. Regenerate the Shop catalog with `python3 scripts/shop_catalog.py`.
5. Test `--list-mcp`, `--with-mcp`, `--no-deps`, and the disabled path.

See [CONTRIBUTING](../CONTRIBUTING.md#adding-an-mcp-server).

## Credits

- [OpenCode](https://opencode.ai)
- [uv](https://docs.astral.sh/uv/)
- [Ruff](https://docs.astral.sh/ruff/)
- [BasedPyright](https://github.com/DetachHead/basedpyright)
- [Code - OSS](https://github.com/microsoft/vscode) / [VSCodium](https://vscodium.com)
- skill authors in [`skills/catalog.json`](../skills/catalog.json)

## License

MIT — see [`LICENSE`](../LICENSE).
