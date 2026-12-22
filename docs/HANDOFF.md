# HANDOFF — stato del progetto open-coDEV

Questo file serve a ripartire dopo un compact. Leggilo prima di toccare codice.
Ultimo aggiornamento: **2026-12-22** (fasi 1–3 completate; release v0.4.0;
contenuti anonimizzati per la pubblicazione).

## Dove siamo

- Repo locale: `~/open-coDEV`
- Remote: `git@github.com:dexRand/open-coDEV.git`
- Branch `main`; le modifiche dopo la v0.4.0 sono in `CHANGELOG.md` → `[Unreleased]`.
- `opencode` globale: `~/.opencode/bin/opencode` **v2.5.1** (serve OpenCode 2; con
  la 2.6+ la web UI nella chat passa di default alla vista nativa). Stessa config per terminale e chat VS Code.
- Code - OSS: 1.138.0.
- **Fase 1 completata e installata live**:
  - language pack C + Python (+ Java opzionale)
  - 30 skill OpenCode installate
  - estensione locale di debug Python
  - settings con deep merge
  - loader shell + `secrets.env`
  - comandi `/permissions*`
- **Fase 2 MCP implementata e applicata live**:
  - catalogo `mcp/catalog.json`
  - `scripts/install_mcp.py` con `disabled: true` per prerequisiti mancanti
  - wrapper filesystem/github/kubernetes/browser
  - `ocmcp` + comandi VS Code per on/off a runtime
  - cleanup del vecchio `chrome-devtools` rotto
- MCP live:
  - connected: `browser`, `context7`, `filesystem`, `github`, `jcodemunch`,
    `proxmox`
  - disabled: `kubernetes` (nessun kubeconfig)
- GitHub token valido per l'account configurato; per ruotarlo:
  `./install.sh --with-mcp github --replace-secrets` (input visibile) e poi
  `opencode service restart`.
- Node v26.14.0, kubectl v1.37.3, Playwright Chromium sono installati in
  user-space; `ocdeps status` li mostra.
- Windows: **solo WSL**; dentro WSL l'editor è **VSCodium per Windows** con
  l'estensione Open Remote - WSL (estensioni, terminale e OpenCode nella
  distro). `--with-wsl-launcher` installa il launcher in
  `%LOCALAPPDATA%\open-coDEV` e crea gli shortcut Desktop/Start Menu via
  interop. Testato su Windows 11, WSL 2.2.4, due monitor con DPI diversi.

## Decisioni bloccate (aggiornate)

- **Linux first**; Windows solo WSL; launcher `.cmd` + PowerShell generato,
  niente installer nativo Windows.
- **System packages opt-in**: `--with-system-deps` chiede conferma prima di
  `sudo`; nessuna installazione silenziosa.
- **MCP nessuno di default**: solo `--with-mcp` / `--without-mcp` / `--only-mcp`.
  I prerequisiti mancanti producono `disabled: true`, non un errore.
- **MCP runtime toggle**: `/mcps` nella web UI, `Ctrl+Alt+M` nella chat VS Code,
  `ocmcp off|on|status|toggle` per il servizio background.
- **Browser**: il MCP opzionale `browser` usa Playwright (Chromium/Firefox/
  WebKit), non Chrome di sistema. Non serve per C/Python/chat/debug.
- **Lingue default**: **C + Python**; opzionali Rust, Go, Bash, Markdown e Java
  (`--with-lang rust,go,bash,markdown,java`).
- **Python**:
  - `uv init` ufficiale (layout `src/<modulo>/`), `--author-from none`
  - Ruff + BasedPyright + Even Better TOML
  - **niente Pylance, niente `ms-python.python`**
  - debug con estensione locale `open-codev-python` che esegue
    `.venv/bin/python -m debugpy.adapter`
  - `debugpy` è dev dependency del progetto (`uv add --dev ... debugpy`)
  - `ms-python.debugpy` **non** è più standalone: dipende da `ms-python.python`
- **Skill default** (`~/.config/opencode/skills/`):
  - `find-skills`
  - pack `addyosmani/agent-skills` (26, include `interview-me`)
  - `caveman` (`opencode/autoinvoke: false`)
  - `ponytail` (`opencode/autoinvoke: false`)
  - `impeccable` (solo SKILL.md + reference; `scripts/`/engine esclusi)
  - opt-in: `modern-web` (Node), `search-skills` (Python, remoto),
    `mechanus` (skill + agenti)
- **Skill installer**:
  - commit pinnati in `skills/catalog.json`
  - lock in `~/.config/opencode/skills.lock.json`
  - niente hook/auto-attivazione; plugin solo come bundle di agenti (`mechanus`)
  - niente file eseguibili: bit `x` rimosso, `scripts/`/`bin/`/`hooks/` esclusi
    (`scripts/` copiati solo per `search-skills`, `allow_scripts`)
- **Language pack**:
  - `languages/<id>/language.json` è l'unica fonte (estensioni, settings,
    snippet, template, prerequisiti)
  - niente `extensions.txt` per pack
  - estensioni base in `extensions.txt` (include `formulahendry.code-runner`)
- **Settings**: deep merge che **preserva le chiavi utente**; array sostituiti;
  backup timestamp.
- **Shell**: default bash colorato in VS Code; loader `secrets.env` per
  bash/zsh/fish, **solo shell interattive**; blocchi idempotenti con marker.
- **Segreti**: `~/.config/opencode/secrets.env` (chmod 600); mai nel repo;
  l'estensione chat li carica prima di `opencode serve` senza loggarli.
- **Permessi**:
  - default `build` = guardrail con `ask`
  - `/permissions/auto` = agente `auto`, niente `ask`, restano hard-deny
  - `/permissions/guarded` = torna a `build`
- **Shop**: fase 3, solo Languages + MCP + Skills. **Non** gestisce i permessi.

## Cosa è implementato nel repo

- `languages/c/`: `language.json`, `settings.json`, `snippets/c.json`,
  `template/` (`main.c`, `.vscode/`, `.gitignore`).
- `languages/python/`: `language.json`, `settings.json`,
  `snippets/python.json`, `template/` (`.vscode/`, `.gitignore`).
- `languages/java/`: pack opzionale senza template.
- `languages/rust/`, `go/`, `bash/`: pack opzionali con template; `system` in
  `language.json` elenca i pacchetti per distro.
- `languages/markdown/`: note stile Obsidian (Foam), senza template.
- `scripts/lang.py`: lista/risolve pack, estensioni, settings, snippet, template,
  prerequisiti.
- `scripts/merge_settings.py`: deep merge base + pack + settings utente.
- `scripts/install_skills.py`: clone sparse, commit pinnati, copia sicura,
  autoinvoke off, audit endpoint, lock.
- `scripts/skill_import.py`: comandi `import` e `update` di `install_skills.py`;
  sorgenti GitHub/git/cartella locale, anteprima e conferma, elenco in
  `~/.config/opencode/skills.user.json` unito al catalogo in lettura (anche dallo
  Shop, in `extension.js`). Test: `scripts/test_skill_import.py`.
- `scripts/mcp_import.py`: `import`/`config`/`forget` di server MCP scelti
  dall'utente (README GitHub, JSON, URL, comando); elenco in
  `~/.config/opencode/mcp.user.json`, unito al catalogo da `install_mcp.py` e
  dallo Shop. I segreti stanno in `secrets.env` come `MCP_<ID>__<NOME>`; nel file
  utente sono `{secret:NOME}`, tradotti in `{env:NOME}` per i server remoti.
  `mcp/bin/run.sh` avvia quelli locali passando solo i loro segreti (OpenCode
  passa a ogni MCP tutto il proprio ambiente). Test: `scripts/test_mcp_import.py`.
- `scripts/new-project.sh`: C, Python, Rust, Go e Bash.
  - Python: `uv init --author-from none --no-workspace`,
    `uv add --dev pytest ruff basedpyright debugpy`, `uv sync`,
    `__main__.py`, guard in `__init__.py`, test smoke tipizzato, `.vscode/`.
- `local-extension/opencode-python-debug/`: debugger `open-codev-python`.
- `local-extension/opencode-add-to-chat/`: selezione → chat + CodeLens C/Python.
- `local-extension/opencode-chat/`: chat nativa di default, web UI con
  `opencodeChat.ui`; carica `secrets.env`.
- `dotfiles/shell/`: `bashrc.snippet`, `zshrc.snippet`, `fish.conf`.
- `dotfiles/opencode-secrets.env.example`.
- `install.sh`: flag lingua/skill/shell, deep merge, estensioni, segreti,
  comandi, guardrail, skill.
- `install.sh --with-system-deps`: propone i pacchetti di sistema con comando
  per distro, conferma esplicita prima di `sudo`, `--dry-run` e
  `--non-interactive` senza sudo.
- `install.sh --uninstall`: rimuove shell block, estensioni locali, MCP gestiti,
  wrapper, comandi e skill installate; mantiene segreti, settings, progetti e
  backup. `--remove-extensions` rimuove anche le estensioni marketplace;
  `--purge` rimuove `secrets.env`, `skills.user.json`, `mcp.user.json` e
  `~/.local/share/open-codev`.
- `skills/catalog.json`: catalogo con commit e licenze.
- `mcp/catalog.json` + `mcp/bin/*.sh`: catalogo MCP e wrapper.
- `scripts/install_mcp.py`: merge config, manifest `mcp-managed.json`,
  `disabled` automatico, pulizia legacy, wrapper.
- `scripts/mcp-toggle.sh`: on/off/status/toggle via API OpenCode.
- `scripts/install_deps.py`: Node LTS/kubectl/Playwright, checksum SHA256,
  install user-space e lock.
- `scripts/deps.py` + `scripts/ocdeps`: status/check/update/audit; lock
  `~/.local/share/open-codev/deps.lock.json`, Playwright pinnato in
  `~/.config/opencode/mcp/versions.env`.
- `scripts/secrets.py` + `scripts/ocsecrets`: list/check/set/unset in
  `secrets.env`, visible input by default, mode 600.
- `local-extension/open-codev-shop`: webview catalogo + azioni Languages
  (install/repair/remove, creazione progetto), MCP (enable/disable/repair, token
  via `secrets.py --stdin`, **Import MCP…**, **Configure**, **Sign in**,
  **Forget**, **Open config**) e Skills (install/remove dal catalogo pinnato,
  **Import skill…**, **Update**, **Forget**),
  tab Languages/MCP/Skills, ricerca, refresh, CSP locale e catalogo generato.
- `scripts/update.py` + `scripts/ocupdate`: self-update con dirty-tree guard,
  fetch/ff-only pull, `--check`, `--dry-run`, `--force`, e rerun di `install.sh`
  con gli argomenti salvati in `~/.config/opencode/install.args`.
- `install.sh --mcp-only`: applica solo la sezione MCP (usato dalla Shop);
  `install_mcp.py list --json`; `secrets.py set --stdin` per input non
  interattivo senza preview.
- `scripts/apply_lang.py`: applica/rimuove settings e snippet di un singolo pack;
  `--check` per lo stato, backup e preservazione delle modifiche utente.
- `scripts/install_skills.py remove`: rimuove solo le directory elencate nel lock
  per un catalogo; preserva skill aggiunte dall'utente.
- Plugin bundle: `mechanus` in `skills/catalog.json` (`kind: plugin`) installa la
  skill, copia `agents/*.md` in `~/.config/opencode/agents/mechanus/` e unisce
  `MONOLITH-00`/`ASU-001`/`ARBITER`/`RECON` in `opencode.jsonc`; rimozione
  ripristina gli agenti precedenti. **Setup models** nello Shop sceglie il modello
  per agente da `opencode models` (default attuali preselezionati) via
  `scripts/mechanus_setup.py`.
- Setup MCP dalla Shop: **Setup Proxmox** (`scripts/proxmox_setup.py`: host,
  porta, utente, token name/value -> `config.json` 600) e **Setup kubeconfig**
  (file picker -> `KUBECONFIG` in `secrets.env` 600). `kubeconfig_ready()` ora
  legge anche il valore da `secrets.env`.
- CLI entries: `modern-web` (`kind: cli`) usa `npx modern-web-guidance install`
  in HOME temporaneo con telemetria disattivata su tre livelli; la skill viene
  copiata in `~/.config/opencode/skills/modern-web-guidance`.
- Python pack: `search-skills` (`kind: pack`) copia `search-layer`,
  `content-extract`, `mineru-extract` con gli script e crea
  `~/.local/share/open-codev/search-skills-venv` (`requests`, `trafilatura`,
  `beautifulsoup4`, `lxml`). Riscrive i path OpenClaw a
  `~/.config/opencode/skills` e aggiunge una nota con il python del venv.
  Credenziali Exa/Tavily/Grok e `MINERU_TOKEN` si impostano dallo Shop con
  **Setup keys** (input password, file 600, nessun valore stampato) o tramite
  `scripts/search_skills_setup.py`.
- `scripts/shop_catalog.py`: genera i cataloghi Shop da `languages/*/language.json`,
  `mcp/catalog.json` e `skills/catalog.json`; `--check` rileva drift.
- `scripts/wsl_launcher.py`: genera `open-coDEV.cmd`, `install-shortcut.ps1` e
  `README.txt`; `--mode windows` apre VSCodium per Windows via
  `scripts/wsl_editor.py`, `--mode linux` l'editor Linux via WSLg.
- `scripts/wsl_editor.py` (`open-codev-wsl-editor.py`, alias `ocode`): trova o
  installa (winget) VSCodium per Windows, installa `jeanp413.open-remote-wsl`,
  scarica il server WSL giusto e lo avvia in una sessione propria prima di
  aprire la finestra (`open --keep` dallo shortcut).
- `scripts/mcp_smoke.py` + `scripts/ocsmoke`: smoke test tool-level per MCP
  (filesystem, github, context7, jcodemunch, proxmox, browser), `--only`,
  `--no-network`, `--json`; skip motivati e nessun segreto stampato.
- `scripts/doctor.py` + `scripts/ocdoctor`: health check di OpenCode, config,
  guardrail, permessi `secrets.env`, servizio, handshake MCP, token GitHub,
  dipendenze, estensioni locali, skill e toolchain. Output umano o `--json`,
  `--strict`, `--no-network`, `--prune-backups N` (retention dei backup);
  non stampa mai i segreti.
- `docs/DEPENDENCIES.md`: policy, update flow, systemd timer, OSV limits.
- `Makefile`: `deps-status`, `deps-check`, `deps-update`, `deps-audit`.
- `ocmcp`, `ocdeps`, `ocsecrets`, `ocdoctor`, `ocsmoke`, `ocupdate` e `ocode`
  alias/function nei loader bash/zsh/fish.
- Estensione chat (0.3.6): pulsante `MCP n/m` con pannello a interruttori per
  server (`media/mcp.js`), `Ctrl+Alt+M` = QuickPick multipla; MCP spenti
  ricordati per workspace (`opencodeChat.mcpOff`) e rispenti a ogni avvio del
  server; `Srv off` offre anche lo stop del servizio background
  (`opencode service stop`). OpenCode avvia gli MCP in modo pigro: la prima
  `/api/mcp` dopo l'avvio può essere vuota (la chat riprova). Test:
  `scripts/test_chat_extension.js` (stub `vscode` + server finto).
- README bilingue **snelli**: `README.md` (English) + `README.it.md`
  (Italiano), con banner, badge, quickstart e link alla documentazione.
- Documentazione in `docs/`: indice `docs/README.md`, `INSTALL`, `ARCHITECTURE`,
  `LANGUAGES`, `OPENCODE`, `MCP`, `DEPENDENCIES`, `PRIVACY`, `TROUBLESHOOTING`,
  `DEVELOPMENT`, `ROADMAP`, `SHOP`, `PLUGINS`, `RELEASE`; piani e handoff restano separati.
- `LICENSE` (MIT), `CONTRIBUTING.md`, `SECURITY.md`, `CHANGELOG.md`, `Makefile`.
- `scripts/test.sh` + `.github/workflows/ci.yml`: shell/Python/JSON checks,
  dry-run in HOME temporanea, CI su push/PR.
- `docs/assets/banner.svg`.
- `install.sh` valida i frammenti shell con `bash -n`/`zsh -n`/`fish -n` prima
  di installarli (un errore in un loader non rompe più la shell).

## Qualità / best practice (audit 2026-12-04)

- logging coerente in `install.sh`/`new-project.sh`: `info`, `step`, `warn`
  (stderr), `die` (stderr + exit 2).
- argomenti con valore obbligatorio validati (`require_arg`), niente `shift 2`
  fuori range.
- `python3 >= 3.10` verificato prima di usarlo.
- scritture atomiche per settings/config/shell block e stage+mv per le
  estensioni locali; backup timestamp.
- `write_json` preserva i permessi del file esistente e pulisce i `.tmp`.
- `load_jsonc` tollera commenti e **trailing comma** (serve per
  `~/.code-index/config.jsonc` di jCodeMunch).
- `--dry-run` non scrive nulla (testato anche per le skill).
- shellcheck + ruff in `scripts/test.sh` e in CI; README link check; dry-run
  delle skill; conflitti di flag.
- test.sh pulisce la HOME temporanea con trap e non lascia cache.
- `--with-mcp` è implementato; `--with-wsl-launcher` genera un launcher Windows
  in `~/.local/share/open-codev/wsl-launcher/`.

## Test eseguiti (fase 1)

- `make test` (`scripts/test.sh`) OK: shell/Python/JSON checks, `--list-mcp`,
  dry-run MCP senza scritture, dry-run in HOME temporanea, conflitti di flag,
  link check su README e tutti i file `docs/*.md`.
- MCP: `--list-mcp`, `--with-mcp proxmox,context7,jcodemunch`, `--without-mcp`,
  `--only-mcp`, `disabled` per filesystem senza npx, cleanup chrome-devtools.
- Toggle live: `mcp-toggle.sh off/on` con `proxmox` (disconnect/connect via API).
- Estensioni: JavaScript `node --check` + package JSON validi.
- Dipendenze in HOME temporanea: Node LTS ufficiale con checksum, `npx` locale,
  wrapper filesystem avviato, Playwright Chromium installato e pinnato,
  `ocdeps status/check/audit` OK.
- `bash -n install.sh scripts/new-project.sh` OK.
- `python3 -m py_compile scripts/*.py` OK.
- JSON/JSONC validi; `--list-langs`, `--list-skills` OK.
- Temp HOME: install completo C+Python, `--only-lang python`,
  `--with-lang java`, `--without-lang c`, `--only-skill caveman`,
  `--with-mcp` → errore atteso.
- Idempotenza: secondo `install.sh` non duplica i blocchi shell; chiavi custom
  di `settings.json` preservate.
- `secrets.env` creato 600; loader bash/zsh/fish presenti.
- Estensioni: 11 marketplace + 3 locali; `extensions.json` corretto.
- Skill: 30 installate, lock 30, nessun file eseguibile/symlink,
  `impeccable` senza `scripts/`, caveman/ponytail con autoinvoke false.
- Python project: `uv init` + deps + sync, `uv run demo`,
  `uv run python -m demo`, pytest verde, ruff pulito, basedpyright 0 errori.
- Debug: DAP test `initialize → launch → output → exited` con
  `.venv/bin/python -m debugpy.adapter`; output del programma corretto.
- Live: install applicato, 33 skill visibili via `/api/skill` (30 + 3 built-in),
  config OpenCode con `model`/`mcp` preservati, `/permissions*` presenti.

## Fase 2 — MCP (implementata)

- [x] Catalogo `mcp/` + merge `opencode.jsonc` con backup/manifest.
- [x] `disabled: true` per MCP con prerequisiti mancanti.
- [x] Segreti via `secrets.env`; wrapper che li caricano.
- [x] `proxmox`, `context7`, `jcodemunch` pronti e testabili.
- [x] `github` pronto con Docker + token (token prompt o `--non-interactive`).
- [x] `filesystem`, `kubernetes`, `browser` configurati con `disabled` finché
  mancano i prerequisiti; `--with-mcp` installa Node/kubectl/browser Playwright
  in user space (niente sudo) e li abilita.
- [x] `chrome-devtools` legacy rimosso; `browser` usa Playwright (Chromium/
  Firefox/WebKit), non Chrome di sistema.
- [x] Toggle runtime: `/mcps`, `Ctrl+Alt+M`, `ocmcp`.
- [x] Update/audit dipendenze: `ocdeps status|check|update|audit`, lock e
  checksum.
- [ ] Fornire un kubeconfig per Kubernetes (prerequisito utente).
- [x] Smoke test MCP tool-level: `ocsmoke` copre filesystem, github, context7,
  jcodemunch, proxmox e browser (pagina `data:` + snapshot + close).

## Shop (fase 3 — completata)

- Webview, cataloghi, azioni Languages/MCP/Skills, test e docs completati
  (#2–#7, epic #1).
- Lo smoke test manuale è in `docs/SHOP.md#manual-smoke-test`.
- **Non** gestisce la modalità permessi: restano `/permissions/auto|guarded`.

## Windows/WSL

- Fatto: rilevamento WSL (`OPEN_CODEV_WSL=0|1` per i test), check `wsl` in
  `ocdoctor`, launcher con `wslg.exe --cd` e shell login interattiva,
  install/uninstall su Windows da WSL.
- Editor (issue #16): default VSCodium per Windows + Open Remote - WSL
  (`--wsl-editor windows`). Con un editor Linux via WSLg la title bar custom
  non massimizza/ripristina: da Electron 43 (electron#52012) la finestra
  frameless massimizzata tiene l'ombra di 32 px e WSLg la mostra
  (microsoft/wslg#1015); nessun flag lo evita. `--wsl-editor linux` (o
  `EDITOR_CLI`) tiene l'editor Linux, ignorando lo shim di VS Code Windows.
- Il server WSL lo avvia `ocode`/lo shortcut, non l'estensione: avviato da lei
  muore con la prima finestra e al riavvio lei aspetta solo 2,5 s (pannello
  OpenCode vuoto). Lo shortcut tiene un `wslg.exe` nascosto finché il server
  gira, così WSL non spegne la distro.
- Interop: se systemd-binfmt toglie `WSLInterop`, l'installer propone (sudo)
  `/etc/binfmt.d/WSLInterop.conf`; `ocdoctor` stampa la correzione.
- `wslg.exe` tiene le virgolette attorno a `-d`: il nome distro resta senza
  virgolette nel `.cmd` (è validato).
- Lo shortcut punta a `cmd.exe /d /c`, non al `.cmd`: così si può fissare alla
  barra delle applicazioni.
- I pack installati dallo Shop scrivono settings e snippet nel profilo Windows
  (`user_dir` in `~/.config/opencode/wsl-editor.json`).
- Fuori scope: icona `.ico` personalizzata; installer nativo Windows; VS Code
  Windows + Remote-WSL di Microsoft (estensione proprietaria: si usa VSCodium
  con Open Remote - WSL, MIT).

## GitHub issues (2026-12-22)

Il lavoro residuo è tracciato su GitHub. Chiuse: **#1** (epic Shop),
**#2–#7** (Shop), **#8** (`--with-system-deps`), **#9** (smoke test MCP),
**#10** (smoke test browser), **#11** (`ocupdate`), **#12**
(`ocdoctor --prune-backups`), **#14** (release), **#15** (CI Debian/Fedora) e
**#16** (editor WSL).

- **#13** Kubernetes, bloccata finché non esiste un nodo/kubeconfig.
- **#19** prove manuali nell'editor: pack Rust, Go, Bash e import di skill.

Release corrente: **v0.4.0** (2026-12-22), vedi `docs/RELEASE.md`.
- WSL/Windows: launcher installabile da WSL; vedi sezione Windows/WSL.

## Come ripartire

```bash
cd ~/open-coDEV
git status
sed -n '1,220p' docs/HANDOFF.md
sed -n '1,260p' docs/PLAN-language-packs.md
sed -n '1,260p' docs/PLAN-mcp-skills.md
sed -n '1,180p' docs/PLAN-shop.md
opencode --version
opencode debug agents
opencode mcp list
ocdeps status
ocdoctor
```

Poi chiedere all’utente cosa preferisce: le prove manuali di **#19**, Kubernetes
(**#13**, serve un nodo/kubeconfig) o una voce di `docs/ROADMAP.md` → Ideas.

La fase 2 MCP è già implementata; non serve rifarla.

## Note e rischi

- `opencode` è globale; terminale e chat VS Code condividono la config.
- Dopo modifiche a `secrets.env`: `opencode service restart` per il terminale,
  `Srv off` e poi `↻` per la chat.
- `ocdoctor` non sostituisce i test: verifica handshake e prerequisiti, non
  esegue tool call su ogni MCP. Il `browser` va provato con una navigazione.
- Prima di `--uninstall`, fermare il server chat (`Srv off` o
  `opencode service stop`); l'uninstall non termina processi in esecuzione.
- `--uninstall` non ripristina `settings.json`/`keybindings.json`: lascia i file
  correnti e i backup. Per un rollback completo usare i `.bak.*`.
- `ocdoctor --prune-backups N` tocca solo i backup generati dall'installer
  (`*.bak.<timestamp>` noti); non elimina file arbitrari.
- `chrome-devtools` live è stato rimosso; il nuovo `browser` è opt-in e
  disabilitato senza Node/browser Playwright.
- `ocmcp` e i comandi VS Code usano l'API sperimentale
  `/api/experimental/mcp/<name>/connect|disconnect`; se OpenCode la cambia,
  vanno aggiornati.
- `ocdeps update` aggiorna solo dipendenze user-space; Node/kubectl di sistema
  restano al package manager. `ocdeps audit` usa OSV per i pacchetti npm
  Playwright; Node/kubectl si tengono aggiornati con `ocdeps check`.
- `impeccable` senza engine: la SKILL.md prevede già il fallback “launcher
  unavailable”; restano linee guida e reference.
- `caveman`/`ponytail` hanno `opencode/autoinvoke: false`: non si attivano da
  soli; l’utente li invoca con `@caveman` / `@ponytail` o esplicitamente.
- `uv init` di default usa il git user globale; `new-project.sh` forza
  `--author-from none` per non mettere dati personali nel `pyproject.toml`.
- `ms-python.debugpy` dipende da `ms-python.python`: **non** usarlo.
- `python.languageServer: "None"` resta nei settings per evitare Pylance se un
  domani qualcuno installa `ms-python.python`.
- Policy hard-deny: best-effort pattern; non sostituiscono backup e buon senso.
- Backup configurazioni live: `*.bak.<timestamp>` accanto ai file.
- Repo: remote SSH `git@github.com:dexRand/open-coDEV.git`.
