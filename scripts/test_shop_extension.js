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

let provider;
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
    showWarningMessage: async () => undefined,
    showErrorMessage: async () => undefined,
    withProgress: async (_options, fn) => fn({ report() {} }),
  },
  ProgressLocation: { Notification: 15 },
  commands: { registerCommand: () => ({ dispose() {} }), executeCommand: async () => {} },
  extensions: { getExtension: () => undefined, all: [] },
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

  console.log("    shop extension cards OK");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => fs.rmSync(home, { recursive: true, force: true }));
