"use strict";
/*
 * Functional test for local-extension/open-codev-shop: loads the real
 * extension.js with a stub `vscode` module and a temporary HOME, then checks
 * the data the cards are built from. Run: node scripts/test_shop_extension.js
 */

const assert = require("assert");
const fs = require("fs");
const Module = require("module");
const os = require("os");
const path = require("path");

const root = path.resolve(__dirname, "..");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "oc-shop-test-"));
process.env.HOME = home;
fs.mkdirSync(path.join(home, ".config", "opencode"), { recursive: true });

// `opencode mcp list` as right after the service starts: empty, then pending,
// then connected. The Shop looks in ~/.local/bin first, so this one is used.
const counter = path.join(home, "mcp-calls");
fs.mkdirSync(path.join(home, ".local", "bin"), { recursive: true });
fs.writeFileSync(
  path.join(home, ".local", "bin", "opencode"),
  `#!/bin/sh
[ "$1 $2" = "mcp list" ] || exit 0
echo x >> '${counter}'
case "$(wc -l < '${counter}' | tr -d ' ')" in
  1) echo "No MCP servers configured" ;;
  2) echo "○ context7  pending" ;;
  *) echo "✓ context7  connected" ;;
esac
`,
  { mode: 0o755 }
);
const mcpCalls = () =>
  fs.existsSync(counter) ? fs.readFileSync(counter, "utf8").split("\n").length - 1 : 0;

let provider;
let answer;
const installed = new Set();
const vscode = {
  workspace: {
    getConfiguration: () => ({ get: () => undefined }),
    workspaceFolders: [{ uri: { fsPath: home } }],
    onDidChangeConfiguration: () => ({ dispose() {} }),
  },
  window: {
    createOutputChannel: () => ({ appendLine() {}, show() {}, dispose() {} }),
    registerWebviewViewProvider: (_id, value) => {
      provider = value;
      return { dispose() {} };
    },
    showInformationMessage: async () => undefined,
    showWarningMessage: async () => answer,
    showErrorMessage: async () => undefined,
    withProgress: async (_options, fn) => fn({ report() {} }),
  },
  ProgressLocation: { Notification: 15 },
  commands: { registerCommand: () => ({ dispose() {} }), executeCommand: async (command, id) => {
      if (command === "workbench.extensions.uninstallExtension") installed.delete(id);
      if (command === "workbench.extensions.installExtension") installed.add(id);
    },
  },
  extensions: { getExtension: (id) => (installed.has(id) ? { id } : undefined), all: [] },
  env: { openExternal: async () => {} },
  Uri: {
    joinPath: (base, ...parts) => ({ fsPath: path.join(base.fsPath, ...parts) }),
    file: (value) => ({ fsPath: value }),
  },
};
const originalLoad = Module._load;
Module._load = function (request, ...rest) {
  return request === "vscode" ? vscode : originalLoad.call(this, request, ...rest);
};

async function cards() {
  const posted = [];
  provider.post = (message) => posted.push(message);
  provider.view = { webview: { postMessage: async (message) => posted.push(message) } };
  await provider.postData();
  const data = posted.filter((item) => item.type === "data").pop();
  assert.ok(data, "postData sent the catalog");
  return data.data;
}

async function main() {
  require(path.join(root, "local-extension/open-codev-shop/extension.js")).activate({
    subscriptions: [],
    extensionUri: { fsPath: path.join(root, "local-extension/open-codev-shop") },
    globalStorageUri: { fsPath: path.join(home, "User", "globalStorage", "local.shop") },
    globalState: { get() {}, update: async () => {} },
    workspaceState: { get() {}, update: async () => {} },
  });
  assert.ok(provider, "provider registered");

  // No repo known: cards say so and offer no actions.
  let data = await cards();
  assert.ok(data.mcp.servers.length, "MCP catalog loaded");
  assert.ok(data.mcp.servers.every((item) => item.repo === false), "no repo, no MCP actions");

  // Repo saved by install.sh: every tab gets its actions, MCP included.
  fs.writeFileSync(path.join(home, ".config", "opencode", "open-codev.repo"), root + "\n");
  data = await cards();
  for (const item of data.mcp.servers) assert.strictEqual(item.repo, true, `mcp ${item.id}`);
  for (const item of data.skills.skills) assert.strictEqual(item.repo, true, `skill ${item.id}`);
  for (const item of data.languages.languages) assert.strictEqual(item.repo, true, `lang ${item.id}`);

  // No managed MCP: one call, no waiting.
  assert.strictEqual(mcpCalls(), 1, "nothing to wait for without managed MCPs");

  // A managed MCP on a cold service: the card waits past empty and pending.
  fs.rmSync(counter);
  fs.writeFileSync(
    path.join(home, ".config", "opencode", "mcp-managed.json"),
    JSON.stringify({ version: 1, managed: { context7: {} } })
  );
  data = await cards();
  const context7 = data.mcp.servers.find((item) => item.id === "context7");
  assert.strictEqual(context7.state, "connected", "waits for a pending MCP");
  assert.strictEqual(mcpCalls(), 3);

  // Rust and C share CodeLLDB: removing one pack keeps it for the other.
  const pack = (id) => data.languages.languages.find((item) => item.id === id);
  assert.ok(pack("rust").canCreate && !pack("markdown").canCreate);
  assert.ok(Array.isArray(pack("rust").toolsMissing));
  await provider.installLanguage("c");
  await provider.installLanguage("rust");
  data = await cards();
  assert.strictEqual(pack("rust").status, "installed");
  answer = "Remove";
  await provider.removeLanguage("rust");
  assert.ok(installed.has("vadimcn.vscode-lldb"), "CodeLLDB kept for C");
  assert.ok(!installed.has("rust-lang.rust-analyzer"));
  assert.ok(!installed.has("tamasfe.even-better-toml"), "Python is not installed");
  await provider.removeLanguage("c");
  assert.strictEqual(installed.size, 0, "nothing left");

  console.log("    shop extension cards OK");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => fs.rmSync(home, { recursive: true, force: true }));
