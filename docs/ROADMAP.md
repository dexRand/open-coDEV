# Roadmap

## Done

- [x] **Language packs** — C, Python, optional Java/Spring
- [x] **Skills** — pinned catalog, lock file, no hooks/executables
- [x] **Shell/secrets** — bash/zsh/fish loaders, `secrets.env` 600
- [x] **Python debugger** — local `debugpy` in `.venv`, no `ms-python.python`
- [x] **Project generator** — C and Python (`uv init` defaults), Rust, Go, Bash
- [x] **MCP catalog** — Proxmox, Context7, jCodeMunch, GitHub, filesystem,
  Kubernetes, browser
- [x] **MCP runtime toggle** — `/mcps`, per-server switches in the chat
  (`MCP` panel, `Ctrl+Alt+M`, remembered per workspace), `ocmcp`, `Srv off` to
  stop the chat server and optionally the background service
- [x] **Dependency management** — Node/kubectl/Playwright user-space install,
  Node/kubectl checksum verification, `ocdeps check/update/audit`
- [x] **Bilingual README + docs**
- [x] **Health check** — `ocdoctor` for OpenCode, config, secrets, MCP, token,
  deps, extensions, skills
- [x] **Uninstall** — `--uninstall`, `--remove-extensions`, `--purge`; keeps
  secrets/settings by default
- [x] **Optional system-deps flag** — `--with-system-deps` with explicit
  confirmation and dry-run
- [x] **Backup retention** — `ocdoctor --prune-backups N` for installer backups
- [x] **WSL launcher** — `.cmd` + shortcuts installed on Windows from WSL, Linux
  editor detection, `ocdoctor` WSL checks (tested on Windows 11 + WSLg)
- [x] **WSL editor (#16)** — VSCodium for Windows + Open Remote - WSL by default
  (a WSLg editor cannot maximize/restore its custom title bar), `ocode`,
  server started by the launcher, WSL interop fix
- [x] **open-coDEV Shop** — catalogs, webview, Languages, MCP, and Skills actions
  (+ tests and docs; epic #1)
- [x] **Skill import** — from GitHub, a git URL, or a local folder, with
  preview, pinned commit, and update; shown in the Shop with the catalog skills
- [x] **MCP import and settings** — from a GitHub README, JSON, a URL, or a
  command, with preview; settings and tokens edited from the Shop cards
- [x] **Runtime MCP smoke tests** — `ocsmoke` for filesystem, GitHub, Context7,
  jCodeMunch, Proxmox, and browser
- [x] **Self-update** — `ocupdate --check|--dry-run|--force` with ff-only pull and
  saved install flags
- [x] **Release process** — checklist, first tag `v0.3.0`, source-only GitHub
  release
- [x] **CI Debian/Fedora** — container matrix running `scripts/test.sh`
- [x] **More language packs** — optional Rust, Go, Bash (with project templates),
  and Markdown, from the installer and the Shop

## Next

- [ ] **Manual testing (#19)** — Rust, Go, and Bash packs, and imports, in the editor
- [ ] **Kubernetes MCP (#13)** — blocked until a node/kubeconfig is available

## Ideas

- Prebuilt starter templates per language
- Export/import of MCP presets
- Local model presets (Ollama/llama.cpp)
