# Piano: Language pack (C, Python, Java opzionale)

Stato: **implementato** (fase 1). Questo documento resta come note di design originali.

> GUI Shop: vedi `docs/PLAN-shop.md` (fase 3).

## 1. Decisioni prese

- Default: **C + Python**.
- Python: stack **minimale open source** — Ruff + BasedPyright + Even Better TOML.
- Niente Pylance (non è su Open VSX); niente `ms-python.python` nel default.
- `uv init` default (layout `src/<nome>/` con build system); `--no-package` solo su richiesta.
- Debug: estensione locale `open-codev-python` (in `local-extension/opencode-python-debug/`)
  che avvia `python -m debugpy.adapter` dal `.venv` del progetto. `debugpy` è una
  dev dependency del progetto (`uv add --dev ... debugpy`), non un'estensione
  Microsoft. Così non serve `ms-python.python` e non c'è telemetria extra.
- Java: **pack opzionale** (`--with-lang java`), non più nelle estensioni base.
- `uv` è il gestore ambiente/progetto Python; `.venv` locale.
- Windows: solo WSL (fase 2); i path restano Linux.
- 0 telemetria: VS Code off, estensioni rispettano `telemetry.telemetryLevel`; nessun analytics.

## 2. Struttura

```
languages/
  c/
    language.json
    settings.json
    snippets/c.json
    template/
      .gitignore
      .vscode/compile_flags.txt
      .vscode/tasks.json
      .vscode/launch.json
  python/
    language.json
    settings.json
    snippets/python.json
    template/
      .vscode/settings.json
      .vscode/tasks.json
      .vscode/launch.json
      # pyproject.toml e src/<nome>/ generati da `uv init`
  java/            # opzionale, fase successiva
    language.json
    settings.json

local-extension/opencode-python-debug/
  package.json       # contributes debugger type open-codev-python
  extension.js       # DebugAdapterExecutable: .venv/bin/python -m debugpy.adapter
```

> `extensions.txt` per-pack non serve: le estensioni sono nell'array
> `extensions` di `language.json`, unica fonte per CLI e shop.

`language.json`:
```json
{
  "id": "python",
  "name": "Python",
  "extensions": [
    "charliermarsh.ruff",
    "detachhead.basedpyright",
    "tamasfe.even-better-toml"
  ],
  "settings": "settings.json",
  "snippets": ["snippets/python.json"],
  "template": "template",
  "prerequisites": ["uv"]
}
```

## 3. Flag installer

| Flag | Comportamento |
|---|---|
| `--with-lang <list\|all>` | Aggiunge pack al default (`c,python`) |
| `--without-lang <list>` | Esclude pack dal default |
| `--only-lang <list>` | Solo i pack indicati (base sempre installata) |
| `--list-langs` | Mostra pack, estensioni e prerequisiti |

- Base sempre: estensioni qualità della vita + estensione locale OpenCode.
- Default linguaggi: `c,python`.
- Java: solo con `--with-lang java`.
- MCP/skill restano indipendenti (`--with-mcp`, `--without-skill`).

## 4. Pack C

- Estensioni: `llvm-vs-code-extensions.vscode-clangd`, `formulahendry.code-runner`, `vadimcn.vscode-lldb`.
- Settings: `clangd.arguments`, `code-runner.executorMap.c` (build/).
- Snippet: `dotfiles/snippets/c.json` → spostato in `languages/c/snippets/c.json`.
- Template: attuale `project-template/` → `languages/c/template/`.
- CodeLens C: Run/Debug sopra `main()` (estensione locale).

## 5. Pack Python (minimale)

### Estensioni
- `charliermarsh.ruff` — lint/format
- `detachhead.basedpyright` — type checking/LSP
- `tamasfe.even-better-toml` — `pyproject.toml`
- debug: estensione locale `local.opencode-python-debug` + `debugpy` nel progetto
  (nessuna estensione Microsoft, nessun `ms-python.python`)

### Settings
```jsonc
{
  "python.languageServer": "None",
  "python.defaultInterpreterPath": "${workspaceFolder}/.venv/bin/python",
  "basedpyright.analysis.typeCheckingMode": "basic",
  "ruff.enable": true,
  "[python]": {
    "editor.defaultFormatter": "charliermarsh.ruff",
    "editor.formatOnSave": true,
    "editor.codeActionsOnSave": {
      "source.fixAll.ruff": "explicit",
      "source.organizeImports.ruff": "explicit"
    }
  },
  "code-runner.executorMap": {
    "python": "cd $dir && uv run python \"$fileName\""
  }
}
```

### Template progetto (uv init default)
Fonti ufficiali: `uv init` (uv ≥0.12) crea di default un’**applicazione** con layout
`src/<nome>/__init__.py`, `pyproject.toml`, `.python-version` e build system
`uv_build`; non crea `main.py` nella root.

```
example-app/
├── .python-version
├── README.md
├── pyproject.toml
└── src/example_app/__init__.py
```

- `scripts/new-project.sh --lang python NAME` esegue **`uv init NAME`** (default
  ufficiale) con `--author-from none` (niente nome/email personale nel
  `pyproject.toml`), poi `uv add --dev pytest ruff basedpyright debugpy`, e
  sovrappone `.vscode/`. Aggiunge `src/<modulo>/__main__.py` e un test smoke
  tipizzato.
- Non scriviamo un template statico “vecchio”: usiamo il comando ufficiale.
  Template statico solo come fallback offline.
- `uv init --no-package NAME` è l’opzione per un semplice `main.py` nella root;
  non è il default.
- Entry point generato: `[project.scripts] name = "name:main"` → `uv run name`.
- `src/<nome>/__init__.py` di esempio:
  ```python
  def main() -> None:
      print("Hello from open-coDEV")
  ```
- Task:
  - `Python: uv sync` → `uv sync`
  - `Python: run` → `uv run python "${file}"`
  - `Python: app` → `uv run <nome>`
  - `Python: pytest` → `uv run pytest`
  - `Python: ruff` → `uv run ruff check .`
  - `Python: basedpyright` → `uv run basedpyright .`
- `.vscode/launch.json`:
  ```jsonc
  {
    "name": "Python: debug (uv)",
    "type": "open-codev-python",   // estensione locale, adapter debugpy del .venv
    "request": "launch",
    "program": "${file}",
    "cwd": "${workspaceFolder}",
    "console": "integratedTerminal",
    "python": "${workspaceFolder}/.venv/bin/python",
    "preLaunchTask": "Python: uv sync"
  }
  ```
- `.gitignore`: `.venv/`, `__pycache__/`, `.pytest_cache/`, `.ruff_cache/`.
- CodeLens Python: Run/Debug sopra `if __name__ == "__main__":` e `def main(`.
- `uv sync` crea `.venv` e installa dev deps.
- Test: `uv run pytest`, `uv run ruff check .`, `uv run basedpyright .`.

### Prerequisiti
- `uv` nel PATH.
- Python 3.12+ (gestito da `uv`/`requires-python`).
- `debugpy` fornito dal progetto (`.venv`), nessun `pip install` globale.
- Progetti esistenti senza debugpy: `uv add --dev debugpy`.

## 6. Merge settings

Il merge attuale è **shallow**. Va reso **deep** per oggetti come:
- `code-runner.executorMap` (C + Python insieme)
- `[python]`
- eventuali settings annidati

Regole:
- oggetti: merge ricorsivo
- array: sostituzione
- valori scalari: il pack più specifico vince
- backup di `settings.json`

## 7. Progetti

`scripts/new-project.sh`:
```bash
./scripts/new-project.sh --lang c myapp
./scripts/new-project.sh --lang python myapp
```
- copia `languages/<lang>/template/` in `myapp/`
- per Python: stampa `cd myapp && uv sync`
- per C: stampa `cd myapp && F6`

## 8. Estensioni locali (CodeLens + debug)

`local-extension/opencode-add-to-chat`:
- C: Run/Debug sopra `main()`
- Python: Run/Debug sopra `if __name__ == "__main__":` / `def main(`
- Run: `code-runner.run`
- Debug: `workbench.action.debug.start`
- Se l'estensione non è attiva, nessun CodeLens.

`local-extension/opencode-python-debug`:
- contribuisce il tipo debug `open-codev-python`;
- `createDebugAdapterDescriptor` avvia `.venv/bin/python -m debugpy.adapter`
  (fallback `python3`), con cwd del workspace;
- usato da `.vscode/launch.json` del template Python.

## 9. Test

1. **Temp HOME** con `--with-lang c,python`: estensioni C+Python, settings deep merge con entrambi gli executor, snippet C+Python, template C+Python.
2. `--only-lang python` → niente C; `--with-lang java` → aggiunge Java.
3. **Python project**: `scripts/new-project.sh --lang python demo` → `uv init demo`,
   `uv add --dev pytest ruff basedpyright debugpy`, overlay `.vscode/`, `uv sync`,
   `uv run demo`, `uv run python -m demo`, `uv run pytest`, `uv run ruff check`,
   `uv run basedpyright`; DAP `initialize → launch → output → exited` con
   `.venv/bin/python -m debugpy.adapter`.
4. **C project**: build/run/debug invariati.
5. **CodeLens**: C e Python.
6. **Telemetria**: VS Code off; estensioni senza analytics; nessuna chiamata extra.

## 10. Rischi / punti aperti

- ~~`ms-python.debugpy` standalone~~: la versione attuale dichiara
  `extensionDependencies: ["ms-python.python"]`. Risolto con adapter locale e
  `debugpy` nel `.venv`; nessuna estensione Microsoft.
- `basedpyright` vs Python extension: `python.languageServer: "None"`.
- `uv` non installato: skip pack Python con istruzioni.
- Java pack: decidere se/when spostare le estensioni Java attuali.
- Template Python: `uv sync` richiede rete la prima volta.
- Snippet Python: nomi/trigger da concordare.
- CodeLens Python: regex `if __name__ ==` e `def main(`.

## Fonti ufficiali verificate (2026-12-04)

- `uv init` — <https://docs.astral.sh/uv/concepts/projects/init/>:
  default = applicazione con `src/<nome>/` e build system; `--no-package` per
  `main.py` nella root.
- Ruff editor setup — <https://docs.astral.sh/ruff/editors/setup/>:
  estensione `charliermarsh.ruff`, formatter e code action su save.
- Python Debugger — <https://github.com/microsoft/vscode-python-debugger>:
  `ms-python.debugpy` **non** è più standalone (dipende da `ms-python.python`);
  per questo open-coDEV usa `debugpy` dal `.venv` con un adapter locale.
- basedpyright — <https://github.com/DetachHead/basedpyright>:
  fork di pyright, disponibile su Open VSX; usato al posto di Pylance.
