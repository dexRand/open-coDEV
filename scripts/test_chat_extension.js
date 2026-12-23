"use strict";
/*
 * Functional test for local-extension/opencode-chat: loads the real
 * extension.js with a stub `vscode` module against a fake OpenCode server.
 * Run: node scripts/test_chat_extension.js
 */

const assert = require("assert");
const { spawnSync } = require("child_process");
const fs = require("fs");
const http = require("http");
const Module = require("module");
const os = require("os");
const path = require("path");

const root = path.resolve(__dirname, "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "oc-chat-test-"));

// ---------- fake OpenCode server ----------
const mcp = {
  alpha: "connected",
  beta: "connected",
  gamma: "disabled",
  broken: "failed",
};
const calls = [];
const sessionBodies = [];
let sessionCounter = 0;
let mcpReads = 0;
let infoVersion = "2.5.1";
let inboxRows = [];

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  const send = (code, body) => {
    res.writeHead(code, { "Content-Type": "application/json" });
    res.end(body === undefined ? "" : JSON.stringify(body));
  };
  if (url.pathname === "/api/info") return send(200, { version: infoVersion });
  if (url.pathname === "/api/session" && req.method === "POST") {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
    });
    req.on("end", () => {
      let body = {};
      try {
        body = raw ? JSON.parse(raw) : {};
      } catch {}
      sessionBodies.push(body);
      if (body.model && !body.model.id) {
        return send(400, { error: { message: 'Missing key at ["model"]["id"]' } });
      }
      sessionCounter += 1;
      return send(200, { data: { id: `ses_${sessionCounter}`, location: body.location } });
    });
    return;
  }
  if (/^\/api\/session\/[^/]+\/inbox$/.test(url.pathname) && req.method === "GET") {
    return send(200, { data: inboxRows });
  }
  if (url.pathname === "/api/mcp") {
    mcpReads += 1;
    // OpenCode boots MCP lazily: the first read after start is empty.
    if (mcpReads === 1) return send(200, { data: [] });
    return send(200, {
      data: Object.entries(mcp).map(([name, status]) => ({
        name,
        status: status === "failed" ? { status, error: "refused" } : { status },
      })),
    });
  }
  const match = url.pathname.match(/^\/api\/experimental\/mcp\/([^/]+)\/(connect|disconnect)$/);
  if (match && req.method === "POST") {
    const [, name, action] = match;
    calls.push(`${action} ${name}`);
    if (name === "broken" && action === "connect") return send(500, { error: "refused" });
    mcp[name] = action === "connect" ? "connected" : "disabled";
    return send(204);
  }
  send(404, { error: "not found" });
});

// ---------- fake `opencode` for `service status|stop` ----------
const fakeOpencode = path.join(tmp, "opencode");
const serviceLog = path.join(tmp, "service.log");
fs.writeFileSync(
  fakeOpencode,
  `#!/bin/sh\nprintf '%s\\n' "$*" >> '${serviceLog}'\n` +
    `[ "$2" = status ] && echo http://127.0.0.1:49999\nexit 0\n`,
  { mode: 0o755 }
);

// ---------- stub vscode ----------
const commands = {};
const state = {};
let provider = null;
let quickPick = null;
let warningAnswer = null;
const messages = [];
const posted = [];
let settings = {};
const configListeners = [];
const opened = [];

const vscode = {
  workspace: {
    getConfiguration: () => ({
      get: (key) => settings[key],
      update: async (key, value) => {
        settings[key] = value;
      },
    }),
    workspaceFolders: [{ uri: { fsPath: tmp } }],
    onDidChangeConfiguration: (listener) => {
      configListeners.push(listener);
      return { dispose() {} };
    },
  },
  window: {
    createOutputChannel: () => ({ appendLine() {}, dispose() {} }),
    registerWebviewViewProvider: (_id, value) => {
      provider = value;
      return { dispose() {} };
    },
    showInformationMessage: async (text) => messages.push(["info", text]),
    showWarningMessage: async (text, ...rest) => {
      messages.push(["warn", text, rest]);
      return typeof warningAnswer === "function" ? warningAnswer(rest) : undefined;
    },
    showErrorMessage: async (text) => messages.push(["error", text]),
    showQuickPick: async (items, options) => {
      assert.ok(options.canPickMany, "quick pick must allow many");
      return quickPick ? quickPick(items) : undefined;
    },
  },
  commands: {
    registerCommand: (id, fn) => {
      commands[id] = fn;
      return { dispose() {} };
    },
    executeCommand: async (id, ...args) => {
      opened.push([id, ...args]);
    },
  },
  env: {
    openExternal: async (uri) => {
      opened.push(["external", uri]);
    },
  },
  ConfigurationTarget: { Global: 1 },
  Uri: {
    joinPath: (base, ...parts) => ({ fsPath: path.join(base.fsPath, ...parts) }),
    parse: (value) => value,
  },
};

const originalLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === "vscode") return vscode;
  return originalLoad.call(this, request, ...rest);
};

async function main() {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  settings = {
    "server.url": url,
    "server.command": fakeOpencode,
    ui: "web",
  };

  const extension = require(path.join(root, "local-extension/opencode-chat/extension.js"));
  const context = {
    subscriptions: [],
    extensionUri: { fsPath: path.join(root, "local-extension/opencode-chat") },
    workspaceState: {
      get: (key) => state[key],
      update: async (key, value) => {
        state[key] = value;
      },
    },
  };
  extension.activate(context);
  assert.ok(provider, "provider registered");
  provider.post = (type, payload = {}) => posted.push({ type, ...payload });
  const lastState = () => posted.filter((item) => item.type === "mcpState").pop();

  // 1. A choice saved earlier is re-applied once the server is up, even if
  //    the first /api/mcp read is empty (lazy MCP boot).
  state["opencodeChat.mcpOff"] = ["beta"];
  await provider.server.ensure();
  await provider.afterServerReady();
  assert.deepStrictEqual(calls, ["disconnect beta"], "saved off-list re-applied");
  assert.strictEqual(lastState().connected, 1);
  assert.strictEqual(lastState().total, 4);
  assert.ok(lastState().rows.find((row) => row.name === "broken").error);

  // Same server generation: no second re-apply.
  calls.length = 0;
  mcp.beta = "connected";
  await provider.afterServerReady();
  assert.deepStrictEqual(calls, [], "prefs applied once per server start");

  // 2. One switch from the panel touches only that server.
  await provider.onMessage({ type: "mcpSet", name: "alpha", on: false });
  assert.deepStrictEqual(calls, ["disconnect alpha"]);
  assert.deepStrictEqual(state["opencodeChat.mcpOff"], ["alpha", "beta"]);
  await provider.onMessage({ type: "mcpSet", name: "beta", on: true });
  assert.deepStrictEqual(state["opencodeChat.mcpOff"], ["alpha"]);

  // 3. "All off" / "All on".
  calls.length = 0;
  await provider.onMessage({ type: "mcpAll", action: "disconnect" });
  assert.deepStrictEqual(calls.sort(), ["disconnect beta"]);
  assert.deepStrictEqual(state["opencodeChat.mcpOff"], ["alpha", "beta", "broken", "gamma"]);
  calls.length = 0;
  await provider.onMessage({ type: "mcpAll", action: "connect" });
  assert.deepStrictEqual(calls.sort(), [
    "connect alpha",
    "connect beta",
    "connect broken",
    "connect gamma",
  ]);
  assert.deepStrictEqual(state["opencodeChat.mcpOff"], []);
  assert.ok(messages.some(([kind]) => kind === "warn"), "failed connect is reported");

  // 4. Ctrl+Alt+M: quick pick with the connected ones pre-checked.
  calls.length = 0;
  quickPick = (items) => {
    const picked = items.filter((item) => item.picked).map((item) => item.name);
    assert.deepStrictEqual(picked.sort(), ["alpha", "beta", "gamma"]);
    return items.filter((item) => item.name === "gamma");
  };
  await commands["opencodeChat.mcpToggle"]();
  assert.deepStrictEqual(calls.sort(), ["disconnect alpha", "disconnect beta"]);
  assert.deepStrictEqual(state["opencodeChat.mcpOff"], ["alpha", "beta", "broken"]);

  // 5. Session deep links follow the server version.
  provider.server.version = "2.5.1";
  assert.ok(provider.buildSessionUrl("ses_1").includes("/server/"), "2.5 route");
  provider.server.version = "v2.6.0";
  assert.ok(provider.buildSessionUrl("ses_1").includes("/?session=ses_1"), "2.6 route");
  provider.server.version = "3.0.1";
  assert.ok(provider.buildSessionUrl("ses_1").includes("/?session=ses_1"), "3.x route");

  // 6. Web UI on OpenCode 2.6 falls back to the native view (old installs
  //    still have "web" in their settings); 2.5.1 keeps the web UI.
  provider.server.version = "";
  provider.server.url = "";
  infoVersion = "2.6.0";
  messages.length = 0;
  await provider.onMessage({ type: "ready" });
  assert.strictEqual(provider.mode(), "native", "2.6 forces the native view");
  assert.ok(
    messages.some(([kind, text]) => kind === "warn" && /2\.6\.0/.test(text)),
    "user is told why"
  );
  assert.ok(!posted.some((item) => item.type === "webUrl"), "no web UI sent on 2.6");
  configListeners.forEach((listener) =>
    listener({ affectsConfiguration: (key) => key === "opencodeChat.server.command" })
  );
  assert.strictEqual(provider.mode(), "web", "changing server.command retries the web UI");
  provider.server.url = "";
  infoVersion = "2.5.1";
  await provider.ensureWeb(false).catch(() => {});
  assert.strictEqual(provider.mode(), "web", "2.5.1 keeps the web UI");

  // 6b. The \u29c9 button: Simple Browser on 2.5, the system browser on 2.6+
  //     (Simple Browser is a webview and can crash the same way).
  opened.length = 0;
  await provider.openInTab();
  assert.strictEqual(opened[0][0], "simpleBrowser.show", "2.5 opens Simple Browser");
  provider.server.version = "";
  provider.server.url = "";
  infoVersion = "2.6.0";
  opened.length = 0;
  await provider.openInTab();
  assert.deepStrictEqual(opened.map((item) => item[0]), ["external"], "2.6 opens the system browser");
  assert.ok(String(opened[0][1]).startsWith(url), "external URL points at the chat server");

  // 6c. opencodeChat.webOnNewServers keeps the web UI on 2.6+; the warning's
  //     "Try web UI anyway" button sets it.
  provider.server.url = "";
  provider.forcedNative = false;
  infoVersion = "2.6.0";
  warningAnswer = (rest) => (rest.includes("Try web UI anyway") ? "Try web UI anyway" : undefined);
  await provider.ensureWeb(true).catch(() => {});
  assert.strictEqual(provider.mode(), "native", "2.6 falls back first");
  assert.strictEqual(settings.webOnNewServers, true, "button enables webOnNewServers");
  configListeners.forEach((listener) =>
    listener({ affectsConfiguration: (key) => key === "opencodeChat.webOnNewServers" })
  );
  assert.strictEqual(provider.mode(), "web", "the setting change retries the web UI");
  posted.length = 0;
  settings.startInSession = false; // the fake server has no session API
  await provider.ensureWeb(true).catch(() => {});
  assert.strictEqual(provider.mode(), "web", "webOnNewServers keeps the web UI on 2.6");
  assert.ok(posted.some((item) => item.type === "webUrl"), "web UI sent on 2.6 when allowed");
  settings.webOnNewServers = false;
  delete settings.startInSession;
  warningAnswer = null;

  // 6d. Session creation sends OpenCode 2's model shape {providerID, id}.
  const lastSessionBody = () => sessionBodies[sessionBodies.length - 1];
  sessionBodies.length = 0;

  settings.model = "deepseek/deepseek-flash";
  await provider.createSessionRaw();
  assert.deepStrictEqual(lastSessionBody().model, {
    providerID: "deepseek",
    id: "deepseek-flash",
  });
  assert.ok(!("model" in lastSessionBody().model), "body.model uses id, not model");

  settings.model = "openrouter/a/b";
  await provider.createSessionRaw();
  assert.deepStrictEqual(lastSessionBody().model, {
    providerID: "openrouter",
    id: "a/b",
  });

  settings.model = "";
  await provider.createSessionRaw();
  assert.ok(!("model" in lastSessionBody()), "empty setting sends no model");

  settings.model = "slow";
  await provider.createSessionRaw();
  assert.ok(!("model" in lastSessionBody()), "model without slash sends no model");

  // A configured model still creates a session through ensureSession/ready path.
  settings.model = "deepseek/deepseek-flash";
  provider.sessionID = "";
  delete state["opencodeChat.sessionID"];
  await provider.ensureSession();
  assert.ok(provider.sessionID, "session created with configured model");
  assert.deepStrictEqual(lastSessionBody().model, {
    providerID: "deepseek",
    id: "deepseek-flash",
  });
  delete settings.model;

  // 6e. onEvent closes the run on interrupted, reports failed runs and tool
  //     errors, and ignores events for other sessions.
  const previousSessionID = provider.sessionID;
  const originalRefreshInbox = provider.refreshInbox;
  const originalRefreshPermissions = provider.refreshPermissions;
  let inboxRefreshes = 0;
  provider.sessionID = "ses_test";
  provider.refreshInbox = async () => {
    inboxRefreshes += 1;
  };
  provider.refreshPermissions = async () => {};

  provider.running = false;
  provider.onEvent({
    type: "session.execution.started",
    data: { sessionID: "ses_test" },
  });
  assert.strictEqual(provider.running, true);
  assert.ok(posted.some((item) => item.type === "running" && item.value === true));

  // Stop: interrupted clears the active state, permissions and queue.
  posted.length = 0;
  inboxRefreshes = 0;
  provider.onEvent({
    type: "session.execution.interrupted",
    data: { sessionID: "ses_test", reason: "user" },
  });
  await Promise.resolve();
  assert.strictEqual(provider.running, false);
  assert.ok(posted.some((item) => item.type === "running" && item.value === false));
  assert.ok(
    posted.some(
      (item) => item.type === "permission" && Array.isArray(item.items) && item.items.length === 0
    )
  );
  assert.strictEqual(inboxRefreshes, 1, "queue is refreshed on interrupted");

  // Failed run: error.message reaches the webview.
  posted.length = 0;
  inboxRefreshes = 0;
  provider.running = true;
  provider.onEvent({
    type: "session.execution.failed",
    data: {
      sessionID: "ses_test",
      error: { type: "auth", message: "bad key", status: 401 },
    },
  });
  await Promise.resolve();
  assert.strictEqual(provider.running, false);
  assert.ok(posted.some((item) => item.type === "running" && item.value === false));
  assert.ok(
    posted.some(
      (item) => item.type === "permission" && Array.isArray(item.items) && item.items.length === 0
    ),
    "permissions are cleared on failed run"
  );
  assert.strictEqual(inboxRefreshes, 1, "queue is refreshed on failed run");
  const failedError = posted.find((item) => item.type === "error");
  assert.ok(failedError, "failed run posts an error");
  assert.ok(/bad key/.test(failedError.message), "error contains the server message");

  // Failed run without an error object does not throw and still shows a message.
  posted.length = 0;
  provider.onEvent({
    type: "session.execution.failed",
    data: { sessionID: "ses_test", error: null },
  });
  const fallbackError = posted.find((item) => item.type === "error");
  assert.ok(fallbackError, "failed run without error posts an error");
  assert.ok(
    typeof fallbackError.message === "string" && fallbackError.message.length > 0,
    "fallback error message is non-empty"
  );

  // Failed run with a string error shows the string.
  posted.length = 0;
  provider.onEvent({
    type: "session.execution.failed",
    data: { sessionID: "ses_test", error: "plain failure" },
  });
  assert.strictEqual(
    posted.find((item) => item.type === "error").message,
    "plain failure"
  );

  // Tool failure: error object without content yields its message.
  posted.length = 0;
  provider.onEvent({
    type: "session.tool.failed",
    data: {
      sessionID: "ses_test",
      id: "tool_1",
      error: { type: "tool.execution", message: "File not found: missing.txt" },
    },
  });
  const failedTool = posted.find((item) => item.type === "toolEnd");
  assert.strictEqual(failedTool.ok, false);
  assert.strictEqual(failedTool.text, "File not found: missing.txt");
  assert.ok(!failedTool.text.includes("[object Object]"));

  // Tool failure: empty content still falls back to the error message.
  posted.length = 0;
  provider.onEvent({
    type: "session.tool.failed",
    data: {
      sessionID: "ses_test",
      id: "tool_empty",
      content: [],
      error: { type: "tool.execution", message: "File not found: empty.txt" },
    },
  });
  const emptyContentTool = posted.find((item) => item.type === "toolEnd");
  assert.strictEqual(emptyContentTool.ok, false);
  assert.strictEqual(emptyContentTool.text, "File not found: empty.txt");

  // Tool failure: non-empty content text wins over the error message.
  posted.length = 0;
  provider.onEvent({
    type: "session.tool.failed",
    data: {
      sessionID: "ses_test",
      id: "tool_content",
      content: [{ type: "text", text: "real output" }],
      error: { type: "tool.execution", message: "ignored error" },
    },
  });
  const contentTool = posted.find((item) => item.type === "toolEnd");
  assert.strictEqual(contentTool.ok, false);
  assert.strictEqual(contentTool.text, "real output");

  // Tool failure: error object without a message never prints [object Object].
  posted.length = 0;
  provider.onEvent({
    type: "session.tool.failed",
    data: { sessionID: "ses_test", id: "tool_2", error: { type: "tool.execution" } },
  });
  assert.notStrictEqual(
    posted.find((item) => item.type === "toolEnd").text,
    "[object Object]"
  );

  // Tool failure: string error is preserved.
  posted.length = 0;
  provider.onEvent({
    type: "session.tool.failed",
    data: { sessionID: "ses_test", id: "tool_3", error: "boom" },
  });
  const stringTool = posted.find((item) => item.type === "toolEnd");
  assert.strictEqual(stringTool.ok, false);
  assert.strictEqual(stringTool.text, "boom");

  // Tool success: content text extraction is unchanged.
  posted.length = 0;
  provider.onEvent({
    type: "session.tool.success",
    data: {
      sessionID: "ses_test",
      id: "tool_4",
      content: [
        { type: "text", text: "hel" },
        { type: "image", data: "ignored" },
        { type: "text", text: "lo" },
      ],
    },
  });
  const successTool = posted.find((item) => item.type === "toolEnd");
  assert.strictEqual(successTool.ok, true);
  assert.strictEqual(successTool.text, "hello");

  // Events for another session are ignored.
  posted.length = 0;
  inboxRefreshes = 0;
  provider.running = true;
  provider.onEvent({
    type: "session.execution.interrupted",
    data: { sessionID: "ses_other", reason: "user" },
  });
  provider.onEvent({
    type: "session.execution.failed",
    data: { sessionID: "ses_other", error: { message: "not mine" } },
  });
  provider.onEvent({
    type: "session.tool.failed",
    data: { sessionID: "ses_other", id: "tool_5", error: "not mine" },
  });
  await Promise.resolve();
  assert.strictEqual(provider.running, true, "other session leaves running state alone");
  assert.strictEqual(inboxRefreshes, 0, "other session does not refresh the queue");
  assert.deepStrictEqual(posted, [], "other session posts nothing");

  provider.running = false;
  provider.refreshInbox = originalRefreshInbox;
  provider.refreshPermissions = originalRefreshPermissions;
  provider.sessionID = previousSessionID;

  // 6f. refreshInbox reads the text from the real GET /inbox row shape
  //     (top-level payload), keeps delivery values, and still accepts the
  //     older nested/text shapes without crashing.
  const inboxSessionID = provider.sessionID;
  provider.sessionID = "ses_test";
  const latestQueue = () => posted.filter((item) => item.type === "queue").pop();

  inboxRows = [
    {
      id: "msg_1",
      type: "user",
      payload: { text: "second message" },
      delivery: "queue",
    },
  ];
  posted.length = 0;
  await provider.refreshInbox();
  assert.deepStrictEqual(latestQueue().items, [
    { id: "msg_1", text: "second message", delivery: "queue" },
  ]);

  inboxRows = [
    { id: "msg_2", payload: { text: "steer me" }, delivery: "steer" },
    { id: "msg_3", payload: { text: "queued" }, delivery: "queue" },
  ];
  posted.length = 0;
  await provider.refreshInbox();
  assert.deepStrictEqual(latestQueue().items, [
    { id: "msg_2", text: "steer me", delivery: "steer" },
    { id: "msg_3", text: "queued", delivery: "queue" },
  ]);

  inboxRows = [
    { id: "msg_4", item: { payload: { text: "nested" }, delivery: "steer" } },
    { id: "msg_5", text: "flat" },
    { id: "msg_6", type: "user" },
    {
      id: "msg_7",
      item: { payload: { text: "nested wins" } },
      payload: { text: "top-level" },
    },
  ];
  posted.length = 0;
  await provider.refreshInbox();
  assert.deepStrictEqual(latestQueue().items, [
    { id: "msg_4", text: "nested", delivery: "steer" },
    { id: "msg_5", text: "flat", delivery: "queue" },
    { id: "msg_6", text: "", delivery: "queue" },
    { id: "msg_7", text: "nested wins", delivery: "queue" },
  ]);

  inboxRows = [];
  posted.length = 0;
  provider.sessionID = inboxSessionID;

  // 6g. secrets.env written by scripts/secrets.py survives loadSecrets()
  //     unchanged, and hand-written single/double/unquoted forms follow bash.
  const secretsHome = path.join(tmp, "secrets-home");
  const secretsFile = path.join(secretsHome, ".config", "opencode", "secrets.env");
  fs.mkdirSync(secretsHome, { recursive: true });
  const previousHome = process.env.HOME;
  const previousEnvFile = settings["server.envFile"];
  process.env.HOME = secretsHome;
  try {
    const setSecret = (name, value) => {
      const result = spawnSync(
        "python3",
        [path.join(root, "scripts/secrets.py"), "set", name, "--stdin"],
        {
          env: { ...process.env, HOME: secretsHome },
          input: value,
          encoding: "utf8",
        }
      );
      assert.strictEqual(result.status, 0, `secrets.py set ${name}: ${result.stderr}`);
    };
    const saved = {
      DEMO_DOLLAR: "pa$$w0rd$abc",
      DEMO_QUOTE: "it's",
      DEMO_DQUOTE: 'say "hi"',
      DEMO_SPACES: "two  spaces",
      DEMO_TILDE: "~literal/path",
      DEMO_BACKSLASH: "back\\slash",
    };
    for (const [name, value] of Object.entries(saved)) setSecret(name, value);
    settings["server.envFile"] = secretsFile;
    const roundTripped = extension.loadSecrets();
    for (const [name, value] of Object.entries(saved)) {
      assert.strictEqual(roundTripped[name], value, `${name} round trips unchanged`);
    }

    // The saved values also reach the fake server.command unchanged.
    const envDump = path.join(tmp, "fake-server-env.json");
    const fakeServe = path.join(tmp, "fake-server.js");
    const dumpFields = Object.keys(saved)
      .map((name) => `${JSON.stringify(name)}: process.env[${JSON.stringify(name)}]`)
      .join(", ");
    fs.writeFileSync(
      fakeServe,
      `#!${process.execPath}
const fs = require("fs");
const http = require("http");
fs.writeFileSync(${JSON.stringify(envDump)}, JSON.stringify({
  ${dumpFields},
  OPENCODE_SERVER_PASSWORD: process.env.OPENCODE_SERVER_PASSWORD,
}));
const port = Number(process.argv[process.argv.indexOf("--port") + 1]);
const server = http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ version: "2.5.1" }));
});
server.listen(port, "127.0.0.1");
`,
      { mode: 0o755 }
    );
    const savedSettings = {
      url: settings["server.url"],
      command: settings["server.command"],
      autoStart: settings["server.autoStart"],
      envFile: settings["server.envFile"],
    };
    const previousServerUrl = provider.server.url;
    const previousServerVersion = provider.server.version;
    const previousServerPassword = provider.server.password;
    const previousGeneration = provider.server.generation;
    settings["server.url"] = "";
    settings["server.command"] = fakeServe;
    settings["server.autoStart"] = true;
    settings["server.envFile"] = secretsFile;
    provider.server.url = "";
    try {
      await provider.server.ensure();
      const dump = JSON.parse(fs.readFileSync(envDump, "utf8"));
      for (const [name, value] of Object.entries(saved)) {
        assert.strictEqual(dump[name], value, `${name} reaches server.command env`);
      }
      assert.ok(dump.OPENCODE_SERVER_PASSWORD, "server password still generated");
    } finally {
      const proc = provider.server.proc;
      const exited = proc
        ? new Promise((resolve) => proc.once("exit", resolve))
        : Promise.resolve();
      provider.server.stop();
      await exited;
      settings["server.url"] = savedSettings.url;
      settings["server.command"] = savedSettings.command;
      if (savedSettings.autoStart === undefined) delete settings["server.autoStart"];
      else settings["server.autoStart"] = savedSettings.autoStart;
      settings["server.envFile"] = savedSettings.envFile;
      provider.server.url = previousServerUrl;
      provider.server.version = previousServerVersion;
      provider.server.password = previousServerPassword;
      provider.server.generation = previousGeneration;
    }

    fs.writeFileSync(
      secretsFile,
      [
        "TEST_SINGLE_HOME='$HOME'",
        "TEST_SINGLE_TILDE='~/x'",
        "TEST_SINGLE_DOLLAR='$UNDEFINED_VAR_37'",
        "TEST_SINGLE_APOS='it'\"'\"'s'",
        "TEST_UNQUOTED_HOME=$HOME/x",
        "TEST_UNQUOTED_BRACED=${HOME}/x",
        "TEST_DQUOTED_HOME=\"$HOME/x\"",
        "TEST_UNQUOTED_TILDE=~/x",
        "TEST_TILDE_NOT_LEADING=a~/x",
        "TEST_TILDE_NOT_LEADING_SLASH=a/~/x",
        "TEST_TILDE_USER=~root/x",
        "TEST_ESCAPE_SPACE=a\\ b",
        "TEST_ESCAPE_DOLLAR=\\$HOME",
        "TEST_ESCAPE_TILDE=\\~/x",
        "TEST_DQUOTED_TILDE=\"~/x\"",
        "TEST_TILDE_ALONE=~",
        "TEST_UNDEFINED=$UNDEFINED_VAR_37",
        "TEST_UNDEFINED_BRACED=${UNDEFINED_VAR_37}",
        "TEST_NO_EXEC=$(printf bad)`printf bad`",
        "TEST_DQUOTE_ESCAPES=\"a\\\"b\\\\c\\$HOME\"",
        "TEST_DQUOTE_BACKTICK=\"\\`notrun\\`\"",
        "TEST_ADJACENT='a'\"b\"'c'",
        "",
      ].join("\n")
    );
    const parsed = extension.loadSecrets();
    assert.strictEqual(parsed.TEST_SINGLE_HOME, "$HOME");
    assert.strictEqual(parsed.TEST_SINGLE_TILDE, "~/x");
    assert.strictEqual(parsed.TEST_SINGLE_DOLLAR, "$UNDEFINED_VAR_37");
    assert.strictEqual(parsed.TEST_SINGLE_APOS, "it's");
    assert.strictEqual(parsed.TEST_UNQUOTED_HOME, secretsHome + "/x");
    assert.strictEqual(parsed.TEST_UNQUOTED_BRACED, secretsHome + "/x");
    assert.strictEqual(parsed.TEST_DQUOTED_HOME, secretsHome + "/x");
    assert.strictEqual(parsed.TEST_UNQUOTED_TILDE, secretsHome + "/x");
    assert.strictEqual(parsed.TEST_TILDE_NOT_LEADING, "a~/x");
    assert.strictEqual(parsed.TEST_TILDE_NOT_LEADING_SLASH, "a/~/x");
    assert.strictEqual(parsed.TEST_TILDE_USER, "~root/x");
    assert.strictEqual(parsed.TEST_ESCAPE_SPACE, "a b");
    assert.strictEqual(parsed.TEST_ESCAPE_DOLLAR, "$HOME");
    assert.strictEqual(parsed.TEST_ESCAPE_TILDE, "~/x");
    assert.strictEqual(parsed.TEST_DQUOTED_TILDE, "~/x");
    assert.strictEqual(parsed.TEST_TILDE_ALONE, secretsHome);
    assert.strictEqual(parsed.TEST_UNDEFINED, "");
    assert.strictEqual(parsed.TEST_UNDEFINED_BRACED, "");
    assert.strictEqual(parsed.TEST_NO_EXEC, "$(printf bad)`printf bad`");
    assert.strictEqual(parsed.TEST_DQUOTE_ESCAPES, 'a"b\\c$HOME');
    assert.strictEqual(parsed.TEST_DQUOTE_BACKTICK, "`notrun`");
    assert.strictEqual(parsed.TEST_ADJACENT, "abc");
  } finally {
    if (previousHome === undefined) delete process.env.HOME;
    else process.env.HOME = previousHome;
    if (previousEnvFile === undefined) delete settings["server.envFile"];
    else settings["server.envFile"] = previousEnvFile;
  }

  // 7. Srv off offers to stop the background service too.
  let offered = [];
  warningAnswer = (rest) => {
    offered = rest.slice(1);
    return "Stop chat + background service";
  };
  await provider.stopServer();
  assert.deepStrictEqual(offered, ["Stop chat server", "Stop chat + background service"]);
  assert.ok(provider.serverStopped, "chat server marked stopped");
  const log = fs.readFileSync(serviceLog, "utf8").trim().split("\n");
  assert.deepStrictEqual(log, ["service status", "service stop"]);
  assert.ok(posted.some((item) => item.type === "serverStopped"));

  console.log("    chat extension MCP picker / stop server OK");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  });
