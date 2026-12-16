const vscode = require("vscode");
const fs = require("fs");
const path = require("path");

function workspaceFolder(session) {
  return (
    session?.workspaceFolder?.uri?.fsPath ||
    vscode.workspace.workspaceFolders?.[0]?.uri?.fsPath ||
    process.cwd()
  );
}

function venvPython(folder) {
  const windows = process.platform === "win32";
  const candidate = path.join(
    folder,
    ".venv",
    windows ? "Scripts" : "bin",
    windows ? "python.exe" : "python"
  );
  if (fs.existsSync(candidate)) return candidate;
  return windows ? "python" : "python3";
}

class DebugAdapterFactory {
  createDebugAdapterDescriptor(session) {
    const folder = workspaceFolder(session);
    const python = venvPython(folder);
    return new vscode.DebugAdapterExecutable(
      python,
      ["-m", "debugpy.adapter"],
      { cwd: folder }
    );
  }
}

function activate(context) {
  context.subscriptions.push(
    vscode.debug.registerDebugAdapterDescriptorFactory(
      "open-codev-python",
      new DebugAdapterFactory()
    )
  );
}

function deactivate() {
  // nothing to do
}

module.exports = { activate, deactivate };
