<p align="center">
  <img src="docs/assets/banner.svg" alt="open-coDEV" width="100%">
</p>

<h1 align="center">open-coDEV</h1>

<p align="center">
  <a href="README.md">English</a> · <strong>Italiano</strong>
</p>

<p align="center">
  <a href="https://github.com/dexRand/open-coDEV/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/dexRand/open-coDEV/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <img alt="Licenza: MIT" src="https://img.shields.io/badge/license-MIT-3fb950">
  <img alt="Piattaforma: Linux, Windows (WSL)" src="https://img.shields.io/badge/platform-Linux%20%7C%20Windows%20(WSL)-1793d1?logo=linux&logoColor=white">
  <img alt="Editor: Code-OSS / VSCodium" src="https://img.shields.io/badge/editor-Code--OSS%20%2F%20VSCodium-007ACC">
  <img alt="OpenCode 2" src="https://img.shields.io/badge/OpenCode-2-0ea5e9">
  <img alt="Python 3.10+" src="https://img.shields.io/badge/python-3.10%2B-3776AB?logo=python&logoColor=white">
</p>

<p align="center">
  Un setup riproducibile <strong>Code - OSS / VSCodium + OpenCode</strong> per <strong>C</strong> e <strong>Python</strong>.<br>
  Chat nella sidebar destra · debugger nel progetto · skill curate.
</p>

---

## Cos'è

open-coDEV installa lo stesso stack di sviluppo su ogni macchina:

- **C** con clangd + CodeLLDB; **Python** con uv, Ruff, BasedPyright e debugger
  `debugpy` locale al progetto — niente Pylance, niente `ms-python.python`.
- **Pacchetti opzionali**: Rust, Go, Bash, Markdown e Java, dalla Shop o con
  `./install.sh --with-lang rust,go,bash,markdown`; vedi [Languages](docs/LANGUAGES.md).
- **OpenCode** nella sidebar destra, con una chat nativa leggera (la web UI
  ufficiale è [opzionale](docs/OPENCODE.md#modes)) e la stessa config della CLI.
- **Skill curate**, più quelle che [importi](docs/SHOP.md#import-a-skill) da
  qualsiasi repository o cartella.
- **Server MCP** dal catalogo o [importati](docs/SHOP.md#import-an-mcp-server) da
  un repository GitHub, JSON, URL o comando, e configurati dalla Shop; nessuno
  attivo di default, on/off a runtime.
- **Segreti in `secrets.env` (600)** e guardrail per l'agente; vedi [Privacy](docs/PRIVACY.md).
- **Dipendenze user-space** per gli MCP (Node e kubectl con checksum, Playwright) e
  aggiornamenti via `ocdeps`.

## Avvio rapido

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
> 1. In PowerShell come amministratore installa WSL con Ubuntu, poi riavvia
>    e crea l'utente Linux:
>
>    ```powershell
>    wsl --install -d Ubuntu
>    ```
>
> 2. Nel terminale Ubuntu installa toolchain e OpenCode 2:
>
>    ```bash
>    sudo apt update && sudo apt install -y build-essential clang clangd gdb make git curl python3 libatomic1
>    curl -LsSf https://astral.sh/uv/install.sh | sh
>    curl -fsSL https://opencode.ai/v2/install | bash
>    ```
>
> 3. Apri un nuovo terminale Ubuntu, poi:
>
>    ```bash
>    opencode auth login
>    git clone -b stable https://github.com/dexRand/open-coDEV.git ~/open-coDEV
>    cd ~/open-coDEV
>    ./install.sh --with-wsl-launcher
>    ```
>
> L'installer prepara **VSCodium per Windows** (con winget, dopo averlo
> chiesto) e l'estensione *Open Remote - WSL*: la finestra è una normale
> finestra Windows, mentre estensioni, terminale e OpenCode girano in Ubuntu.
> Aprilo dal collegamento **open-coDEV** sul Desktop o nel menu Start di
> Windows (trascinaci sopra una cartella per aprirla; con il clic destro lo fissi
> alla barra delle applicazioni), oppure con
> `ocode [cartella]` in Ubuntu. Dettagli: **[Install → WSL](docs/INSTALL.md#wsl)**.

Altre distro, flag e prerequisiti: **[Install](docs/INSTALL.md)**.

Dopo l'installer riapri **tutte** le finestre dell'editor (Code - OSS o VSCodium). Poi verifica:

```bash
ocdoctor
```

Controlla estensioni, MCP, segreti, dipendenze e servizio. La checklist
completa è in **[Install](docs/INSTALL.md)**.

## Documentazione

> La documentazione tecnica è in inglese, in `docs/`.

| Documento | Contenuto |
|---|---|
| [Install](docs/INSTALL.md) | prerequisiti, flag, cosa installa, shell, segreti |
| [Architecture](docs/ARCHITECTURE.md) | componenti, processi, diagrammi |
| [Languages](docs/LANGUAGES.md) | C, Python, Rust, Go, Bash, Markdown, Java, progetti, snippet, debug |
| [OpenCode](docs/OPENCODE.md) | chat, permessi, skill, stop server |
| [MCP](docs/MCP.md) | catalogo, dipendenze automatiche, Playwright, toggle |
| [Shop](docs/SHOP.md) | webview catalogo per linguaggi, MCP, skill |
| [Plugins](docs/PLUGINS.md) | bundle come Mechanus (skill + agenti) |
| [Dependencies](docs/DEPENDENCIES.md) | Node/kubectl/Playwright, update, audit |
| [Privacy](docs/PRIVACY.md) | telemetria, segreti, rete |
| [Troubleshooting](docs/TROUBLESHOOTING.md) | errori comuni e soluzioni |
| [Development](docs/DEVELOPMENT.md) | test, CI, struttura, contribuire |
| [Release](docs/RELEASE.md) | versioning, checklist di release, tag |
| [Roadmap](docs/ROADMAP.md) | fatto, prossimi passi, idee |

## Stato

Fase 1 (linguaggi, skill, shell/segreti, debugger Python), fase 2 (MCP, toggle
runtime, gestione dipendenze), smoke test MCP, open-coDEV Shop (cataloghi,
azioni Languages/MCP/Skills), self-update e release `v0.5.1` sono implementati.
Vedi [Roadmap](docs/ROADMAP.md).

## Licenza

MIT — vedi [`LICENSE`](LICENSE).
