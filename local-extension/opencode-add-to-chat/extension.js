const vscode = require("vscode");

/* --- Selection action: send to local OpenCode Chat --- */
function sendSelection() {
  return vscode.commands
    .executeCommand("opencodeChat.addSelection")
    .then(undefined, (err) => {
      vscode.window.showErrorMessage(
        "OpenCode Chat unavailable: " + (err && err.message ? err.message : err)
      );
    });
}

/* --- Run/Debug CodeLens above the entry point --- */
const ENTRY_PATTERNS = {
  c: [/^\s*(?:int|void)\s+main\s*\(/],
  python: [
    /^\s*(?:async\s+)?def\s+main\s*\(/,
    /^\s*if\s+__name__\s*==\s*["']__main__["']\s*:/,
  ],
};

function makeCodeLensProvider(language) {
  const patterns = ENTRY_PATTERNS[language] || [];
  return {
    provideCodeLenses(document) {
      const max = Math.min(document.lineCount, 5000);
      for (let i = 0; i < max; i++) {
        const text = document.lineAt(i).text;
        if (!patterns.some((pattern) => pattern.test(text))) continue;
        const range = new vscode.Range(i, 0, i, text.length);
        return [
          new vscode.CodeLens(range, {
            title: "Run",
            command: "code-runner.run",
          }),
          new vscode.CodeLens(range, {
            title: "Debug",
            command: "workbench.action.debug.start",
          }),
        ];
      }
      return [];
    },
  };
}

const codeActionProvider = {
  provideCodeActions(document, range) {
    if (!range || range.isEmpty) {
      return [];
    }
    const action = new vscode.CodeAction(
      "Send to OpenCode",
      vscode.CodeActionKind.QuickFix
    );
    action.command = {
      command: "opencodeAddToChat.send",
      title: "Send selection to OpenCode Chat",
    };
    return [action];
  },
};

function activate(context) {
  context.subscriptions.push(
    vscode.commands.registerCommand("opencodeAddToChat.send", sendSelection),
    vscode.languages.registerCodeActionsProvider(
      { pattern: "**" },
      codeActionProvider,
      { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }
    ),
    vscode.languages.registerCodeLensProvider(
      { language: "c" },
      makeCodeLensProvider("c")
    ),
    vscode.languages.registerCodeLensProvider(
      { language: "python" },
      makeCodeLensProvider("python")
    )
  );
}

function deactivate() {
  // nothing to do
}

module.exports = { activate, deactivate };
