# Piano: MCP + Skill preconfezionati per OpenCode

Stato: **implementato** (fase 2, 2026-12-04). Il catalogo e i test vivono nel repo.

> Language pack (C/Python/Java): vedi `docs/PLAN-language-packs.md`.
> GUI Shop: vedi `docs/PLAN-shop.md` (fase 3).

## 0. Decisioni finali (2026-12-04)

- **Shell:** default **bash** con prompt colorato; rilevamento bash/zsh/fish e flag
  `--shell bash|zsh|fish|auto|all`. Code - OSS terminal default bash.
- **Filesystem MCP:** scrivibili workspace + `/tmp` + `OPENCODE_MCP_FS_DIRS`;
  **read-only** `/etc`, `/var/log`, `/usr`, `/var/lib` (diagnostica PC). Le modifiche
  a `/etc` si fanno via shell + `sudo` (con approvazione) o aggiungendo la cartella
  esplicitamente. Nessun accesso dinamico: l’MCP non può “chiedere” root da solo.
- **Python:** `uv init` default (layout `src/`), debugpy standalone su
  `.venv/bin/python`, telemetria off via `telemetry.telemetryLevel`.
- **Skill default:** `find-skills`, pack DEV `addyosmani`, `caveman`, `ponytail`,
  `impeccable`.
- **`modern-web-guidance`:** opt-in (`--with-skill modern-web`), richiede Node.
- **`blessonism/search-skills`:** opt-in, non default; `find-skills` è già inclusa.
- **OpenCode:** MCP spenti con `"disabled": true` (non `enabled`).

## 1. Decisioni dall'intervista

- **Linux first.** Windows solo **WSL** (niente installer nativo); launcher/icona desktop in fase 2.
- **MCP: nessuno di default.** Solo con flag esplicite; selezione fine-grained.
- **Skill: set curato di default.** Installabili/escludibili con flag.
- **Segreti:** un unico `~/.config/opencode/secrets.env` (chmod 600) + config Proxmox separata; mai nel repo.
- **0 telemetria/analytics ovunque.** Chiamate funzionali a GitHub/Context7/Google ammesse; se un tool non permette di disattivare l’analytics, si esclude o si sostituisce con una versione locale.
- **Selezione MCP con prerequisiti mancanti:** prompt per i token (input nascosto), skip + istruzioni per prerequisiti non-segreto (kubeconfig, config Proxmox); `--non-interactive` salta senza chiedere.
- **Stessa config per terminale e chat VS Code.** `opencode` è globale (`/usr/bin/opencode` v2.4.4); non esiste una versione per-terminale.

## 2. Architettura

### Flag `install.sh`

| Flag | Comportamento |
|---|---|
| `--with-mcp <list\|all>` | Aggiunge MCP al set gestito; `all` = tutto il catalogo |
| `--without-mcp <list>` | Rimuove solo gli MCP gestiti dal setup |
| `--only-mcp <list>` | Installa esattamente quelli |
| `--list-mcp` | Mostra catalogo, prerequisiti e stato |
| `--without-skill <list>` | Esclude skill dal set default |
| `--only-skill <list>` | Installa solo le skill indicate |
| `--list-skills` | Mostra catalogo skill |
| `--browser <chromium\|firefox\|webkit>` | Browser Playwright per il MCP `browser` |
| `--no-deps` | Non installare Node/kubectl/browser Playwright |
| `--non-interactive` | Non chiede token MCP; salta ciò che manca |
| `--dry-run` | Mostra cosa farebbe, senza scrivere |
| `--with-wsl-launcher` | Fase 2: launcher/icona WSL per VSCodium |

Default: nessun MCP, skill curate, nessuna telemetria.

### Segreti

- `dotfiles/opencode-secrets.env.example` → copiato in `~/.config/opencode/secrets.env` con `chmod 600`.
- Variabili principali:
  - `GITHUB_PERSONAL_ACCESS_TOKEN`
  - `CONTEXT7_API_KEY` (opzionale)
  - `PROXMOX_MCP_CONFIG`
  - `KUBECONFIG` (opzionale)
  - `DISABLE_TELEMETRY=1`
  - `JCODEMUNCH_TOKENIZER_DOWNLOAD=0`
  - `OPENCODE_MCP_FS_DIRS` (dir extra per filesystem MCP)
- Proxmox: `~/.config/proxmox-mcp-plus/config.json` generato da `config.example.json`, `chmod 600`.
- Caricamento:
  - terminale: blocchi in `dotfiles/shell/bashrc.snippet`, `zshrc.snippet`, `fish.conf` che fanno `source` se il file esiste;
  - VS Code: `local-extension/opencode-chat` carica `secrets.env` prima di lanciare `opencode serve`;
  - dopo modifiche: `opencode service restart` (il servizio in background non vede nuove env a caldo).

### Merge config OpenCode

- Backup di `~/.config/opencode/opencode.jsonc`.
- Manifest `~/.config/opencode/mcp-managed.json` con gli ID gestiti dal setup.
- Gli MCP non selezionati non vengono aggiunti; `--without-mcp` rimuove solo quelli gestiti.
- `enabled: false` non esiste in OpenCode v2: per un MCP configurato ma spento si
  usa `"disabled": true`.
- `environment` supporta `{env:NAME}`; i segreti possono essere referenziati senza
  scriverli nel file (`GITHUB_PERSONAL_ACCESS_TOKEN: "{env:GITHUB_PERSONAL_ACCESS_TOKEN}"`).
- Nessun path personale: tutto tramite `$HOME`, env o autodetect.

## 3. Catalogo MCP

| ID | Tipo | Comando / install | Prerequisiti | Segreti | Telemetria |
|---|---|---|---|---|---|
| `github` | local (stdio) | Docker `ghcr.io/github/github-mcp-server` o binary release | Docker oppure binario | `GITHUB_PERSONAL_ACCESS_TOKEN` | Nessuna analytics; chiamate GitHub API funzionali |
| `proxmox` | local (stdio) | `uvx proxmox-mcp-plus` | `uvx`, config JSON | token Proxmox nel config | Locale, nessuna telemetria |
| `filesystem` | local (stdio) | wrapper: `npx -y @modelcontextprotocol/server-filesystem` con root e `--read-only-dir` | Node/npx | nessuno | Locale; legge `/etc`/`/var/log` in sola lettura |
| `kubernetes` | local (stdio) | `npx -y mcp-server-kubernetes` | `kubectl`, kubeconfig | kubeconfig | Locale |
| `context7` | remote | `https://mcp.context7.com/mcp` + Bearer | rete | `CONTEXT7_API_KEY` (opzionale) | Query funzionali a Upstash; nessun analytics noto |
| `jcodemunch` | local (stdio) | `uvx jcodemunch-mcp` | `uvx` | nessuno | **Off:** `share_savings: false`, `tokenizer_download: false` |
| `browser` | local (stdio) | `npx -y @playwright/mcp@<pinned>` | Node/npx, browser Playwright | nessuno | Playwright non invia analytics; browser gestito da Playwright |
| `modern-web` | skill/CLI | `npx modern-web-guidance@latest install --telemetry=false` | Node/npx | nessuno | **Off:** `~/.mwgrc` `{"telemetry": false}` + `DISABLE_TELEMETRY=1` |

Note:
- Implementazione: `mcp/catalog.json` + `scripts/install_mcp.py`; manifest
  `~/.config/opencode/mcp-managed.json`.
- I server con prerequisiti mancanti vengono scritti con `disabled: true`, non
  saltati: restano visibili e si abilitano al rerun.
- Toggle runtime: `/mcps` (web UI), `Ctrl+Alt+M` (chat VS Code),
  `ocmcp off|on|status|toggle` (servizio background). Usa l'API sperimentale
  `/api/experimental/mcp/<name>/connect|disconnect`.
- Dipendenze user-space: `scripts/install_deps.py` installa Node LTS, kubectl
  stable e browser Playwright con checksum SHA256; `--with-mcp` lo fa
  automaticamente.
- Update/audit: `scripts/deps.py` + `ocdeps status|check|update|audit`; lock in
  `~/.local/share/open-codev/deps.lock.json`, Playwright pinnato in
  `~/.config/opencode/mcp/versions.env`.
- `browser` usa Playwright (Chromium/Firefox/WebKit), non Chrome di sistema.
- `modern-web` non è un MCP: è una skill/CLI. Va nel catalogo skill, non MCP.
- `filesystem`: wrapper con root **scrivibili** = workspace (`$PWD`) + `/tmp` +
  `OPENCODE_MCP_FS_DIRS`; **read-only** = `/etc`, `/var/log`, `/usr`, `/var/lib`
  (solo se esistono). Usa `--read-only-dir` del server ufficiale.
- `filesystem` scritture: permission `fs_write_*`/`fs_edit_*`/`fs_move_*` =
  **ask**; letture/listati = allow. Le modifiche a `/etc` si fanno via shell
  `sudo` (con approvazione) o aggiungendo la cartella alle root scrivibili.
- `filesystem`: `$HOME` **non** è incluso di default (evita `.ssh` e segreti);
  per i dotfile si usa la shell o `OPENCODE_MCP_FS_DIRS`.
- `browser`: Playwright Chromium/Firefox/WebKit; browser scaricato in
  `~/.cache/ms-playwright`; niente Chrome di sistema. `--browser` sceglie il motore.
- `chrome-devtools` legacy è stato **rimosso**; il nuovo `browser` è opt-in e
  resta `disabled` senza Node/browser Playwright.
- `github`: preferire Docker se il daemon è disponibile; altrimenti binary release pinnata con SHA.

## 4. Catalogo Skill

Install path: `~/.config/opencode/skills/<nome>/` (una cartella per skill).

| Skill / pack | Fonte | Note |
|---|---|---|
| `find-skills` | `vercel-labs/skills` | è il link `agenticskills.io/skills/find-skills`; già installata, aggiornare/pinnare |
| pack DEV (26 skill, incl. `interview-me`) | `addyosmani/agent-skills` | default; solo `SKILL.md` + asset testuali |
| `caveman` | `JuliusBrussee/caveman` | solo `skills/caveman`; **no** plugin/proxy/hook |
| `ponytail` | `DietrichGebert/ponytail` | solo `skills/ponytail`; extra (`review`, `audit`, ecc.) opzionali |
| `search-skills` (opzionale) | `blessonism/search-skills` | deep search multi-fonte; **non** è `find-skills`; dipendenze Python; ricerca remota |
| `impeccable` | `pbakaus/impeccable` | `.opencode/skills/impeccable`; **no** design hook; verificare engine/telemetria |
| `modern-web-guidance` | `GoogleChrome/modern-web-guidance-src` | install via CLI con telemetria off; richiede Node; default da confermare |

Regole:
- Copiare **solo** skill e asset non eseguibili; niente hook/plugin/auto-attivazione.
- `skills.lock.json` con repo, commit, path, licenza.
- `--without-skill`/`--only-skill`.
- `caveman` e `ponytail` sono comportamentali: installati con
  `metadata.opencode/autoinvoke: false`, non si attivano da soli; l’utente li
  invoca con `@caveman` / `@ponytail` o esplicitamente.
- `search-skills` richiede `requests`, `trafilatura`, `beautifulsoup4`, `lxml`; installer verifica e propone `pip --user`/venv.
- `impeccable`: verificare che il binario engine non chiami casa; se non disattivabile, escludere l’engine e tenere solo linee guida.

## 5. Matrice telemetria

| Componente | Default | Switch off | Note |
|---|---|---|---|
| OpenCode | `share: disabled`, `update: notify` | `update: disable` se vuoi zero check | nessuna telemetria |
| VS Code | `telemetry.telemetryLevel: off` | già off | — |
| GitHub MCP | API funzionali | n/a | nessun analytics |
| Context7 | query funzionali | non usarlo / self-host se disponibile | la query va a Upstash |
| jcodemunch | contatore anonimo | `share_savings: false`; `tokenizer_download: false` | locale |
| modern-web | telemetria ON di default | `~/.mwgrc` + `DISABLE_TELEMETRY=1` + `--telemetry=false` | guide retrieval/search query |
| Playwright browser | nessuna analytics nota | browser gestito da Playwright; niente Chrome di sistema |
| Proxmox/Kubernetes/filesystem | locali | n/a | nessuna telemetria |
| Skill Markdown | nessuna rete | n/a | audit script: escludere hook/plugin |

Audit obbligatorio prima del merge: grep di endpoint analytics/telemetry nei file installati; test di rete su avvio e su una chiamata tool.

## 6. Test

1. **Statico:** `bash -n`, JSON valido, nessun segreto/path personale nel repo.
2. **Temp HOME:** `--dry-run`, nessun MCP default, selezione MCP, prerequisiti mancanti (`--non-interactive`), merge/backup, `secrets.env` 600, skill copiate.
3. **Runtime:** `opencode mcp list` per gli MCP selezionati; log di avvio; test tool innocui (filesystem read, Context7 docs, GitHub search se token).
4. **Skill:** verifica presenza cartelle; avvio di `interview-me` e di una skill DEV.
5. **Estensione VS Code:** carica `secrets.env`, avvia `opencode serve`, web UI vede gli MCP.
6. **Telemetria:** cattura rete su avvio e tool call; devono comparire solo endpoint funzionali attesi.
7. **WSL (fase 2):** VSCodium in WSLg + launcher/icona desktop.

## 7. Fasi

1. [x] Approvazione piano.
2. [x] Base: `secrets.env`, loader shell/estensione, flag skill/MCP, fix config MCP attuale, skill default.
3. [x] MCP locali senza segreti: filesystem, jcodemunch, proxmox (con `disabled` se manca Node).
4. [x] MCP remoti/token: github, context7, kubernetes, browser (token/prerequisiti gestiti).
5. [x] Audit telemetria + docs.
6. [ ] WSL launcher/icona.
7. [x] Risultati e rifiniture.

## 8. Rischi / punti aperti

- Node/npx **non installato** live: `--with-mcp` lo installa in
  `~/.local/share/open-codev/node` con checksum, senza sudo. `--no-deps` lascia
  il server `disabled`.
- `ocdeps check/update` vanno eseguiti periodicamente per Node/kubectl/Playwright;
  `ocdeps audit` copre i pacchetti npm Playwright via OSV.
- `kubectl`/`helm` assenti: Kubernetes MCP verrà saltato finché non installati.
- Browser Playwright non installato: `--with-mcp browser` lo scarica in
  `~/.cache/ms-playwright`; non serve Chrome di sistema.
- `search-skills` ha dipendenze Python e usa ricerca remota.
- `impeccable` include engine/hook: tenere solo skill, verificare telemetria.
- `jcodemunch` ha un contatore anonimo di default: va disattivato.
- `modern-web` ha telemetria ON di default: va disattivata su tre livelli.
- Il servizio OpenCode in background non vede nuove env: serve restart.
- Filesystem MCP: policy directory da definire (workspace + extra).
- Skill comportamentali multiple: evitare auto-attivazione.

## Fonti ufficiali verificate (2026-12-04)

- OpenCode MCP — <https://opencode.ai/docs/mcp-servers/>:
  `mcp.servers`, `disabled: true` per non connettere, `{env:NAME}` per i segreti.
- modern-web-guidance — README: telemetria ON di default; off con
  `~/.mwgrc` `{"telemetry": false}`, `DISABLE_TELEMETRY=1`, `--telemetry=false`.
- jcodemunch — README/privacy: contatore anonimo (`share_savings: false`) e
  download tokenizer (`tokenizer_download: false`).
- find-skills — <https://agenticskills.io/skills/find-skills> = `vercel-labs/skills@find-skills`
  (già installata). `blessonism/search-skills` è una cosa diversa.
- filesystem MCP — README ufficiale: `--read-only` e `--read-only-dir` per
  proteggere `/etc`/`/var/log` mantenendo la lettura; allowed dirs da CLI.
  <https://github.com/modelcontextprotocol/servers/tree/main/src/filesystem>

## Guardrail agente (minimo ma reale)

Sorgente: `dotfiles/opencode-privacy.jsonc` (merge in `~/.config/opencode/opencode.jsonc`).

- `external_directory`: `ask` fuori dal progetto; allow solo `/etc/*`,
  `/var/log/*`, `/tmp/*` in lettura.
- `shell`: base allow (zero frizioni), ma:
  - `sudo *`, `rm *`, `dd *`, `git push *`, `pacman -*`, `systemctl *`,
    `chmod -R *`, `chown -R *` → **ask**
  - `pacman -Q*`/`-Ss*`/`-Si*`, `systemctl status *` → **allow**
  - `rm -rf /`, `rm -rf /*`, `rm -rf ~*`, `rm -rf $HOME*`, `mkfs *`,
    `shutdown *`, `reboot *`, `poweroff *` → **deny**
- `edit`: workspace allow; `/etc/*`, `/boot/*`, `/usr/*` → **ask**.
- MCP filesystem (`fs_*`): read/list allow; write/append/edit/create/move/copy → **ask**.
- `websearch` deny, `webfetch` ask; `.env` read ask (default OpenCode).
- Le regole sono ordinate e vince l'ultima che matcha.

Test da fare: `rm -rf /` → deny; `sudo ...` → ask; `edit /etc/...` → ask;
`fs_write /etc/...` → rifiutato dal server (read-only) e/o ask.

## Modalità auto (agente `auto`)

- `agents.auto` (`mode: primary`) con `permissions: [{ action: "*", resource: "*", effect: "allow" }]`.
- I guardrail `ask` globali vengono sovrascritti; restano le **policy hard-deny**:
  - `rm -rf /`, `/etc*`, `/usr*`, `/var/lib*`, `/boot*`, `/root*`, `/home`,
    `/lib*`, `/bin*`, `/sbin*`, `/proc*`, `/sys*`, `/dev*`, `/mnt*`, `/media*`
  - `sudo rm -rf ...` equivalenti
  - `mkfs *`, `dd *of=/dev/*`
  - `shutdown/reboot/poweroff`, `systemctl poweroff/reboot/halt`
  - `chmod -R 777 /...`, `chown -R * /...`
- Le policy non si possono approvare né override: sono hard deny.
- Il default `build` resta guardrail; `/permissions/auto` e `/permissions/guarded`
  cambiano l’agente della sessione. `/permissions` mostra l’aiuto.
- Nota: `auto` non bypassa il read-only del filesystem MCP su `/etc`/`/var/log`;
  per modifiche di sistema usa shell/edit (ora permessi) o configura il server
  diversamente.
