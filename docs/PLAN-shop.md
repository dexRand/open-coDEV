# Piano: open-coDEV Shop (GUI marketplace locale)

Stato: **implementato in v0.3.0** (epic #1, slice #2–#7). Questo documento
resta come note di design originali.

> La modalità permessi (`/permissions/auto` / `/permissions/guarded`) **non**
> passa dallo shop: è un comando OpenCode. Lo shop gestisce solo pack/MCP/skill.

## 1. Obiettivo

Una GUI dentro Code - OSS/VSCodium che assomigli alla vista **Extensions**, ma gestisca i nostri pack:

- **Languages**: C, Python, Java (opzionale)
- **MCP**: GitHub, Proxmox, filesystem, Kubernetes, Context7, jcodemunch, browser
- **Skills**: caveman, ponytail, search-skills, pack DEV, impeccable, modern-web

Per ogni elemento: descrizione, cosa installa, prerequisiti, stato, pulsante Installa/Disabilita, “Crea progetto”, “Mostra comando”.

Niente marketplace pubblico: è un’estensione **locale** (`local.open-codev-shop`), catalogo offline, nessun servizio esterno.

## 2. Architettura

```
local-extension/open-codev-shop/
  package.json
  extension.js
  media/
    shop.html
    shop.css
    shop.js
    icons/...
  catalog/
    languages.json
    mcp.json
    skills.json
    prerequisites.json
```

- Il catalogo è **generato** da `languages/*/language.json`, `mcp/catalog.json`,
  `skills/catalog.json` durante `install.sh`, così CLI e GUI non divergono.
- La webview è dichiarata in un **view container activity bar** “open-coDEV”,
  con vista **Shop**; comando `open-coDEV: Open Shop` per aprirla in una scheda editor.
- La chat OpenCode resta nella secondary sidebar, separata.

## 3. UI

- Header: titolo, ricerca, refresh, badge prerequisiti.
- Tab: **Languages** / **MCP** / **Skills**.
- Card:
  - nome + icona + descrizione breve
  - “include”: estensioni, settings, snippet, template (linguaggi); comando/tipo (MCP); fonte/commit (skill)
  - badge stato: `installed` / `missing` / `partial` / `needs setup`
  - prerequisiti: `uv`, Node, kubectl, Docker, Chrome, token
  - azioni: Installa, Aggiorna, Crea progetto, Mostra comando, Log
- Progress/log drawer in basso, con output dei comandi.
- Tema: variabili `--vscode-*`; nessuna risorsa remota.
- CSP: script locali, nessuna connessione esterna.

## 4. Azioni

### Languages
- Install:
  - estensioni via `workbench.extensions.installExtension` (Open VSX);
  - settings/snippets/template via `scripts/apply-lang.sh <id>` (stessa logica della CLI);
  - backup settings;
  - stato aggiornato.
- Create project:
  - folder picker;
  - copia `languages/<id>/template`;
  - per Python: `uv sync`;
  - per C: suggerisce F6.
- Remove/Disable:
  - linguaggi: rimuove solo settings/snippet gestiti e propone disinstallazione estensioni;
  - non cancella progetti.

### MCP
- Install/Enable: `./install.sh --with-mcp <id>` (stesso merge/backup/manifest).
- Disable/Remove: `./install.sh --without-mcp <id>`.
- Token mancante: prompt `showInputBox({password:true})`, scrive `secrets.env` con 600, mai in chiaro nella UI.
- Prerequisiti non-segreto: mostra istruzioni e lascia il MCP disabilitato.
- Status: legge `opencode.jsonc` + `mcp-managed.json`; pulsante “Verifica” esegue `opencode mcp list`.

### Skills
- Install/Update: `./install.sh --only-skill <id>` o `--with-skill`.
- Status: cartella in `~/.config/opencode/skills/<id>`.
- Mostra fonte/commit/licenza.

## 5. Status e prerequisiti

- Estensioni: `vscode.extensions.getExtension(id)`.
- Settings: `vscode.workspace.getConfiguration`.
- Snippet/template: `fs.existsSync`.
- MCP: parse JSONC + manifest + secrets.
- Skill: `fs.existsSync`.
- Prerequisiti: `which`/`command -v` via `child_process` (Linux/WSL), con cache breve.
- `opencode mcp list` solo on-demand (può avviare processi).

## 6. Integrazione con CLI

- Catalogo condiviso generato da `scripts/build-catalog.sh` o Python.
- La GUI non reimplementa il merge: chiama gli stessi script:
  - `scripts/apply-lang.sh`
  - `install.sh --with-mcp/--without-mcp`
  - `install.sh --only-skill/--with-skill`
- Per le estensioni, la GUI usa le API VS Code; la CLI usa `code --install-extension`.
  - Aggiungere `--skip-extensions` a `install.sh` per riuso da GUI.
- Log: la GUI mostra stdout/stderr degli script in un drawer.

## 7. Sicurezza / telemetria

- Catalogo locale, nessun fetch remoto.
- Nessuna telemetria; nessun analytics.
- Nessuno script remoto: solo file del repo.
- Settings con backup; secrets `chmod 600`; mai loggati.
- Installazioni estensioni solo da Open VSX.

## 8. Fasi

1. CLI + language pack + MCP/skill testati.
2. Shop MVP: activity bar, catalogo, tab Languages, status, install, create project, log.
3. Tab MCP: status, install/disable, prompt token, prerequisiti.
4. Tab Skills: status, install/update.
5. Rifinitura: ricerca, badge, “open in editor tab”, refresh automatico.

## 9. Rischi / punti aperti

- `workbench.extensions.installExtension` può richiedere conferma/riavvio.
- Disinstallare estensioni/settings in modo reversibile è delicato: meglio “Disable” + mostra comando.
- `opencode mcp list` può essere lento/avviare processi: on-demand.
- Prompt token: gestire annullamento e non scrivere file se l’utente annulla.
- Differenza tra GUI in WSL/VSCodium e terminale: stessa config utente, ma il server OpenCode in background va riavviato.
- Catalogo duplicato: generarlo, non scriverlo a mano.
- Java pack ancora opzionale.
