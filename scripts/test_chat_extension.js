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
let promptBodies = [];
let heldPrompts = [];
let heldPromptResolvers = [];
let eventResponses = [];

function nextHeldPrompt() {
  if (heldPrompts.length) return Promise.resolve(heldPrompts.shift());
  return new Promise((resolve) => heldPromptResolvers.push(resolve));
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  const send = (code, body) => {
    res.writeHead(code, { "Content-Type": "application/json" });
    res.end(body === undefined ? "" : JSON.stringify(body));
  };
  if (url.pathname === "/api/info") return send(200, { version: infoVersion });
  if (url.pathname === "/api/event") {
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.write(": connected\n\n");
    eventResponses.push(res);
    return;
  }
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
  if (/^\/api\/session\/[^/]+$/.test(url.pathname) && req.method === "GET") {
    const id = decodeURIComponent(url.pathname.split("/").pop());
    return send(200, { data: { id, location: { directory: tmp } } });
  }
  if (/^\/api\/session\/[^/]+\/message$/.test(url.pathname) && req.method === "GET") {
    return send(200, { data: [] });
  }
  if (/^\/api\/session\/[^/]+\/permission$/.test(url.pathname) && req.method === "GET") {
    return send(200, { data: [] });
  }
  if (/^\/api\/session\/[^/]+\/prompt$/.test(url.pathname) && req.method === "POST") {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
    });
    req.on("end", () => {
      let body = {};
      try {
        body = raw ? JSON.parse(raw) : {};
      } catch {}
      promptBodies.push(body);
      const text = String(body.text || "");
      if (text.includes("SLOW_HTTP_FAIL")) {
        const held = { res, body };
        const resolver = heldPromptResolvers.shift();
        if (resolver) resolver(held);
        else heldPrompts.push(held);
        return;
      }
      if (text.includes("HTTP_FAIL")) return send(500, { error: "prompt refused" });
      return send(200, { data: {} });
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
const outputLines = [];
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
    createOutputChannel: () => ({
      appendLine: (text) => outputLines.push(text),
      dispose() {},
    }),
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

// Minimal DOM for rendering the real native chat webview script.
function loadChat() {
  class Node {
    constructor(tag) {
      this.tag = tag;
      this.children = [];
      this.parentNode = null;
      this.listeners = {};
      this.dataset = {};
      this.style = {
        height: "",
        setProperty(name, value) {
          this[name] = value;
        },
        removeProperty(name) {
          delete this[name];
        },
      };
      this.className = "";
      this.hidden = false;
      this.disabled = false;
      this.value = "";
      this.scrollHeight = 20;
      this.scrollTop = 0;
      this.clientHeight = 100;
      this.attributes = {};
      this.focusCalls = 0;
      this.selectionStart = 0;
      this.selectionEnd = 0;
      let text = "";
      Object.defineProperty(this, "textContent", {
        get: () => text,
        set: (value) => {
          text = String(value == null ? "" : value);
          for (const child of this.children) child.parentNode = null;
          this.children = [];
        },
      });
    }
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    removeChild(child) {
      const index = this.children.indexOf(child);
      if (index >= 0) this.children.splice(index, 1);
      child.parentNode = null;
      return child;
    }
    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
    }
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    }
    addEventListener(type, handler) {
      (this.listeners[type] = this.listeners[type] || []).push(handler);
    }
    dispatch(type, event = {}) {
      for (const handler of this.listeners[type] || []) handler(event);
    }
    focus() {
      this.focusCalls += 1;
    }
    setSelectionRange(start, end) {
      this.selectionStart = start;
      this.selectionEnd = end;
    }
    getBoundingClientRect() {
      return { bottom: 0, right: 0 };
    }
  }

  const elements = {};
  const messageListeners = [];
  const posted = [];
  let onPost = null;
  const body = new Node("body");
  const documentElement = new Node("html");
  const document = {
    body,
    documentElement,
    getElementById: (id) => (elements[id] = elements[id] || new Node(id)),
    createElement: (tag) => new Node(tag),
  };
  const window = {
    innerWidth: 1024,
    addEventListener: (type, handler) => {
      if (type === "message") messageListeners.push(handler);
    },
    OcMcp: {
      create: () => ({
        render() {},
        setDisabled() {},
      }),
    },
  };
  const vscode = {
    postMessage(message) {
      posted.push(message);
      return onPost ? onPost(message) : undefined;
    },
  };
  const code = fs.readFileSync(
    path.join(root, "local-extension/opencode-chat/media/chat.js"),
    "utf8"
  );
  new Function("document", "window", "acquireVsCodeApi", code)(
    document,
    window,
    () => vscode
  );
  return {
    document,
    window,
    posted,
    elements,
    input: elements.input,
    messagesEl: elements.messages,
    sendBtn: elements.send,
    setOnPost(fn) {
      onPost = fn;
    },
    receive(data) {
      for (const handler of messageListeners) handler({ data });
    },
  };
}

function userBubbles(chat) {
  return chat.messagesEl.children.filter(
    (child) => typeof child.className === "string" && child.className.includes("msg user")
  );
}

function systemLines(chat) {
  return chat.messagesEl.children
    .filter((child) => child.className === "system")
    .map((child) => child.textContent);
}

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

  // 8. Native send recovery: sendFailed carries the unique local bubble id
  //    when ensureReady or POST /prompt fails, and stop/restart during start
  //    posts sendFailed without an error line.
  const sendSavedUi = settings.ui;
  const sendSavedForcedNative = provider.forcedNative;
  const sendSavedSessionID = provider.sessionID;
  const sendSavedServerStopped = provider.serverStopped;
  const sendSavedEpoch = provider.lifecycleEpoch;
  const sendSavedServer = {
    url: provider.server.url,
    version: provider.server.version,
    password: provider.server.password,
    generation: provider.server.generation,
  };
  const sendOriginalEnsureReady = provider.ensureReady;
  const sendOriginalRefreshInbox = provider.refreshInbox;
  settings.ui = "native";
  provider.forcedNative = true;
  provider.sessionID = "ses_send";
  provider.serverStopped = false;
  warningAnswer = null;

  posted.length = 0;
  promptBodies.length = 0;
  await provider.onMessage({ type: "send", text: "  hello server  ", delivery: "queue" });
  const okUser = posted.find((item) => item.type === "userMessage");
  assert.ok(okUser, "successful send posts the user bubble");
  assert.match(okUser.message.id, /^local-\d+-\d+$/);
  assert.strictEqual(okUser.message.text, "hello server");
  assert.ok(
    promptBodies.some((body) => body.text === "hello server" && body.delivery === "queue")
  );
  assert.ok(!posted.some((item) => item.type === "sendFailed"), "accepted prompt has no sendFailed");
  assert.ok(!posted.some((item) => item.type === "error"), "accepted prompt has no error line");

  posted.length = 0;
  promptBodies.length = 0;
  await provider.onMessage({ type: "send", text: "HTTP_FAIL please", delivery: "steer" });
  const httpFailUser = posted.find((item) => item.type === "userMessage");
  const httpFailed = posted.find((item) => item.type === "sendFailed");
  assert.ok(httpFailed, "POST /prompt failure posts sendFailed");
  assert.strictEqual(httpFailed.id, httpFailUser.message.id, "sendFailed carries the bubble id");
  assert.strictEqual(httpFailed.text, "HTTP_FAIL please");
  assert.ok(
    posted.some((item) => item.type === "error" && /HTTP 500/.test(item.message)),
    "POST /prompt failure keeps the error line"
  );

  provider.ensureReady = async () => {
    throw new Error("OpenCode non risponde");
  };
  posted.length = 0;
  promptBodies.length = 0;
  await provider.onMessage({ type: "send", text: "offline text", delivery: "queue" });
  const offlineFailed = posted.find((item) => item.type === "sendFailed");
  assert.ok(offlineFailed, "ensureReady failure posts sendFailed");
  assert.match(offlineFailed.id, /^local-\d+-\d+$/);
  assert.strictEqual(offlineFailed.text, "offline text");
  assert.ok(!posted.some((item) => item.type === "userMessage"), "no bubble for failed ensureReady");
  assert.ok(
    posted.some((item) => item.type === "error" && /non risponde/.test(item.message)),
    "ensureReady failure posts the error line"
  );
  provider.ensureReady = sendOriginalEnsureReady;

  let releaseSendGate = null;
  const sendGate = new Promise((resolve) => {
    releaseSendGate = resolve;
  });
  let gateCalls = 0;
  provider.ensureReady = () => {
    gateCalls += 1;
    return sendGate;
  };
  posted.length = 0;
  promptBodies.length = 0;
  const sendA = provider.onMessage({ type: "send", text: "AA", delivery: "queue" });
  const sendB = provider.onMessage({ type: "send", text: "BB", delivery: "queue" });
  releaseSendGate();
  await Promise.all([sendA, sendB]);
  assert.strictEqual(gateCalls, 2);
  const twoUsers = posted.filter((item) => item.type === "userMessage");
  assert.strictEqual(twoUsers.length, 2);
  assert.notStrictEqual(twoUsers[0].message.id, twoUsers[1].message.id, "local ids are unique");
  assert.deepStrictEqual(
    twoUsers.map((item) => item.message.text).sort(),
    ["AA", "BB"]
  );
  assert.ok(!posted.some((item) => item.type === "sendFailed"));
  provider.ensureReady = sendOriginalEnsureReady;

  let inboxCalls = 0;
  provider.refreshInbox = async () => {
    inboxCalls += 1;
    if (inboxCalls > 1) throw new Error("inbox boom");
  };
  posted.length = 0;
  promptBodies.length = 0;
  const outputBeforeInbox = outputLines.length;
  await provider.onMessage({ type: "send", text: "accepted prompt", delivery: "queue" });
  assert.strictEqual(inboxCalls, 2, "ensureReady refreshed the inbox once, send refreshed it again");
  assert.ok(promptBodies.some((body) => body.text === "accepted prompt"));
  assert.ok(
    !posted.some((item) => item.type === "sendFailed"),
    "refreshInbox error is not a send failure"
  );
  assert.ok(
    !posted.some((item) => item.type === "error"),
    "refreshInbox error does not post an error line"
  );
  assert.ok(
    outputLines.slice(outputBeforeInbox).some((line) => line.includes("[inbox]")),
    "refreshInbox error is logged"
  );
  provider.refreshInbox = sendOriginalRefreshInbox;

  provider.ensureReady = async () => {};
  provider.server.stopping = true;
  posted.length = 0;
  promptBodies.length = 0;
  await provider.onMessage({
    type: "send",
    text: "recovered while stopping flag stuck",
    delivery: "queue",
  });
  assert.ok(
    posted.some(
      (item) =>
        item.type === "userMessage" &&
        item.message.text === "recovered while stopping flag stuck"
    ),
    "stuck server.stopping flag does not suppress a healthy send"
  );
  assert.ok(
    promptBodies.some((body) => body.text === "recovered while stopping flag stuck"),
    "stuck server.stopping flag still posts the prompt"
  );
  assert.ok(!posted.some((item) => item.type === "sendFailed"));
  assert.ok(!posted.some((item) => item.type === "error"));
  provider.server.stopping = false;
  provider.ensureReady = sendOriginalEnsureReady;

  let rejectRestartReady = null;
  let restartReadyCalls = 0;
  provider.ensureReady = () => {
    restartReadyCalls += 1;
    if (restartReadyCalls === 1) {
      return new Promise((_, reject) => {
        rejectRestartReady = reject;
      });
    }
    provider.serverStopped = false;
    provider.server.stopping = false;
    return Promise.resolve();
  };
  posted.length = 0;
  promptBodies.length = 0;
  const restartingSend = provider.onMessage({
    type: "send",
    text: "restarted during start",
    delivery: "queue",
  });
  await provider.restart();
  assert.strictEqual(provider.serverStopped, false, "new ensureReady reset serverStopped");
  assert.strictEqual(provider.server.stopping, false, "new ensureReady reset stopping");
  rejectRestartReady(new Error("restart interrupted"));
  await restartingSend;
  const restartFailed = posted.find((item) => item.type === "sendFailed");
  assert.ok(restartFailed, "restart during start posts sendFailed");
  assert.strictEqual(restartFailed.text, "restarted during start");
  assert.ok(!posted.some((item) => item.type === "userMessage"), "no bubble on restart failure");
  assert.ok(
    !posted.some((item) => item.type === "error"),
    "restart during start posts no error line"
  );
  provider.ensureReady = sendOriginalEnsureReady;

  let rejectStopReady = null;
  provider.ensureReady = () =>
    new Promise((_, reject) => {
      rejectStopReady = reject;
    });
  posted.length = 0;
  promptBodies.length = 0;
  const stoppedSend = provider.onMessage({
    type: "send",
    text: "stopped during start",
    delivery: "queue",
  });
  const previousWarning = warningAnswer;
  warningAnswer = (rest) => (rest.includes("Stop chat server") ? "Stop chat server" : undefined);
  await provider.stopServer();
  warningAnswer = previousWarning;
  rejectStopReady(new Error("server stopped"));
  await stoppedSend;
  const stopFailed = posted.find((item) => item.type === "sendFailed");
  assert.ok(stopFailed, "stop during start posts sendFailed");
  assert.strictEqual(stopFailed.text, "stopped during start");
  assert.ok(!posted.some((item) => item.type === "userMessage"), "no bubble on stop failure");
  assert.ok(!posted.some((item) => item.type === "error"), "stop during start posts no error line");
  provider.ensureReady = sendOriginalEnsureReady;

  // 9. Real media/chat.js: prefill keeps the draft, sendFailed restores the
  //    text in order and removes the local user bubble.
  const joinBlocks = (a, b) => String(a).replace(/\n+$/, "") + "\n\n" + String(b);
  const firstBlock = "File: `a.txt` (lines 1-1)\n\n```txt\nhello\n```\n";
  const secondBlock = "File: `b.txt` (lines 2-2)\n\n```js\nconst x = 1;\n```\n";
  const fallbackChat = loadChat();
  const draft = "Why does this function return null for empty input?";
  fallbackChat.input.value = draft;
  const focusBefore = fallbackChat.input.focusCalls;
  fallbackChat.receive({ type: "prefill", text: firstBlock });
  assert.strictEqual(fallbackChat.input.value, joinBlocks(draft, firstBlock));
  assert.strictEqual(fallbackChat.input.selectionStart, fallbackChat.input.value.length);
  assert.strictEqual(fallbackChat.input.selectionEnd, fallbackChat.input.value.length);
  assert.ok(fallbackChat.input.focusCalls > focusBefore, "prefill focuses the box");
  assert.strictEqual(fallbackChat.input.style.height, "20px", "prefill resizes the box");

  fallbackChat.receive({ type: "prefill", text: secondBlock });
  assert.strictEqual(
    fallbackChat.input.value,
    joinBlocks(joinBlocks(draft, firstBlock), secondBlock)
  );
  assert.ok(
    fallbackChat.input.value.indexOf("hello") < fallbackChat.input.value.indexOf("const x"),
    "both blocks stay in order"
  );
  assert.ok(
    !fallbackChat.input.value.includes("\n\n\n"),
    "no double blank lines from trailing newlines"
  );

  const emptyChat = loadChat();
  emptyChat.input.value = "   \n";
  emptyChat.receive({ type: "prefill", text: firstBlock });
  assert.strictEqual(emptyChat.input.value, firstBlock, "empty box gets exactly the code block");

  const failedChat = loadChat();
  failedChat.input.value = "sent then failed";
  failedChat.sendBtn.dispatch("click");
  assert.strictEqual(failedChat.input.value, "", "send clears the box immediately");
  assert.strictEqual(
    failedChat.posted.filter((item) => item.type === "send").pop().text,
    "sent then failed"
  );
  failedChat.receive({
    type: "userMessage",
    message: { id: "local-fail-1", role: "user", text: "sent then failed" },
  });
  failedChat.receive({
    type: "userMessage",
    message: { id: "local-keep", role: "user", text: "keep" },
  });
  assert.strictEqual(userBubbles(failedChat).length, 2);
  failedChat.receive({ type: "sendFailed", id: "local-fail-1", text: "sent then failed" });
  assert.strictEqual(failedChat.input.value, "sent then failed");
  assert.deepStrictEqual(
    userBubbles(failedChat).map((node) => node.dataset.id),
    ["local-keep"]
  );
  failedChat.receive({
    type: "userMessage",
    message: { id: "local-fail-1", role: "user", text: "again" },
  });
  assert.strictEqual(
    userBubbles(failedChat).filter((node) => node.dataset.id === "local-fail-1").length,
    1,
    "removed id is not kept in the node cache"
  );

  const mergeChat = loadChat();
  mergeChat.input.value = "new typed";
  mergeChat.receive({ type: "sendFailed", id: "local-a", text: "failed old" });
  assert.strictEqual(mergeChat.input.value, "failed old\n\nnew typed");

  const orderChat = loadChat();
  orderChat.input.value = "user followed up";
  orderChat.receive({ type: "sendFailed", id: "local-a", text: "A" });
  orderChat.receive({ type: "sendFailed", id: "local-b", text: "B" });
  assert.strictEqual(orderChat.input.value, "A\n\nB\n\nuser followed up");

  const emptyOrderChat = loadChat();
  emptyOrderChat.receive({ type: "sendFailed", id: "local-a", text: "A" });
  emptyOrderChat.receive({ type: "sendFailed", id: "local-b", text: "B" });
  assert.strictEqual(emptyOrderChat.input.value, "A\n\nB");

  const prefillAfterFail = loadChat();
  prefillAfterFail.receive({ type: "sendFailed", id: "local-a", text: "A" });
  prefillAfterFail.receive({ type: "prefill", text: firstBlock });
  assert.strictEqual(prefillAfterFail.input.value, joinBlocks("A", firstBlock));
  prefillAfterFail.receive({ type: "sendFailed", id: "local-b", text: "B" });
  assert.strictEqual(
    prefillAfterFail.input.value,
    joinBlocks(joinBlocks("A", "B"), firstBlock),
    "earlier failure stays before later failure and the prefilled block"
  );

  const rewriteChat = loadChat();
  rewriteChat.receive({ type: "sendFailed", id: "local-a", text: "A" });
  rewriteChat.input.value = "ABC";
  rewriteChat.receive({ type: "sendFailed", id: "local-b", text: "X" });
  assert.strictEqual(
    rewriteChat.input.value,
    "X\n\nABC",
    "edited box is treated as user text, not as restored text"
  );

  const leadingLinesChat = loadChat();
  leadingLinesChat.receive({ type: "sendFailed", id: "local-a", seq: 1, text: "A" });
  leadingLinesChat.input.value = "A\n\n\nhello";
  leadingLinesChat.receive({ type: "sendFailed", id: "local-b", seq: 2, text: "X" });
  assert.strictEqual(
    leadingLinesChat.input.value,
    "A\n\nX\n\n\nhello",
    "user-typed leading blank lines are preserved"
  );

  const seqOrderChat = loadChat();
  seqOrderChat.receive({ type: "sendFailed", id: "local-b", seq: 2, text: "second" });
  seqOrderChat.receive({ type: "sendFailed", id: "local-a", seq: 1, text: "first" });
  assert.strictEqual(
    seqOrderChat.input.value,
    "first\n\nsecond",
    "failed texts are restored in send order"
  );

  // 10. Real chat.js wired to the extension provider: a successful send keeps
  //     the box empty, an HTTP failure restores before text typed meanwhile,
  //     and an unreachable server shows the error without leaving a bubble.
  const bridge = (chat) => {
    const pending = [];
    provider.post = (type, payload = {}) => {
      posted.push({ type, ...payload });
      chat.receive({ type, ...payload });
    };
    chat.setOnPost((message) => {
      if (message.type === "ready") return undefined;
      const promise = provider.onMessage(message);
      pending.push(promise);
      return promise;
    });
    return pending;
  };

  provider.serverStopped = false;
  provider.ensureReady = sendOriginalEnsureReady;
  provider.refreshInbox = sendOriginalRefreshInbox;

  posted.length = 0;
  promptBodies.length = 0;
  const successChat = loadChat();
  const successPending = bridge(successChat);
  successChat.input.value = "hello from the box";
  successChat.sendBtn.dispatch("click");
  assert.strictEqual(successChat.input.value, "", "box stays empty after send starts");
  await Promise.all(successPending.splice(0));
  assert.ok(promptBodies.some((body) => body.text === "hello from the box"));
  assert.strictEqual(successChat.input.value, "", "accepted send leaves the box empty");
  const successBubbles = userBubbles(successChat);
  assert.strictEqual(successBubbles.length, 1, "accepted send shows one user bubble");
  assert.strictEqual(successBubbles[0].children[1].textContent, "hello from the box");
  assert.ok(!systemLines(successChat).some((line) => line.startsWith("Error:")));

  provider.ensureReady = async () => {
    throw new Error(
      "OpenCode non risponde (fetch failed). Controlla il comando opencodeChat.server.command."
    );
  };
  posted.length = 0;
  promptBodies.length = 0;
  const downChat = loadChat();
  const downPending = bridge(downChat);
  downChat.input.value = "typed while down";
  downChat.sendBtn.dispatch("click");
  assert.strictEqual(downChat.input.value, "");
  await Promise.all(downPending.splice(0));
  assert.ok(
    posted.some(
      (item) => item.type === "sendFailed" && item.text === "typed while down" && item.id
    )
  );
  assert.ok(
    posted.some(
      (item) =>
        item.type === "error" &&
        /non risponde/.test(item.message) &&
        /fetch failed/.test(item.message)
    )
  );
  assert.strictEqual(downChat.input.value, "typed while down", "failed text is back in the box");
  assert.strictEqual(
    userBubbles(downChat).length,
    0,
    "no user bubble remains for the failed send"
  );
  assert.ok(
    systemLines(downChat).some((line) => line.includes("Error:") && line.includes("fetch failed")),
    "the error line is shown"
  );

  provider.ensureReady = sendOriginalEnsureReady;
  posted.length = 0;
  promptBodies.length = 0;
  const pendingChat = loadChat();
  const pendingHttp = bridge(pendingChat);
  pendingChat.input.value = "SLOW_HTTP_FAIL one";
  pendingChat.sendBtn.dispatch("click");
  assert.strictEqual(pendingChat.input.value, "");
  const held = await nextHeldPrompt();
  assert.strictEqual(held.body.text, "SLOW_HTTP_FAIL one");
  assert.strictEqual(
    userBubbles(pendingChat).length,
    1,
    "local bubble shown while the prompt is pending"
  );
  pendingChat.input.value = "new text typed meanwhile";
  held.res.writeHead(500, { "Content-Type": "application/json" });
  held.res.end(JSON.stringify({ error: "prompt refused" }));
  await Promise.all(pendingHttp.splice(0));
  assert.strictEqual(
    pendingChat.input.value,
    "SLOW_HTTP_FAIL one\n\nnew text typed meanwhile",
    "failed text goes before text typed meanwhile"
  );
  assert.strictEqual(userBubbles(pendingChat).length, 0, "failed user bubble is removed");
  assert.ok(
    posted.some((item) => item.type === "sendFailed" && item.text === "SLOW_HTTP_FAIL one")
  );
  assert.ok(posted.some((item) => item.type === "error" && /HTTP 500/.test(item.message)));
  assert.ok(
    systemLines(pendingChat).some((line) => line.includes("Error:") && line.includes("HTTP 500"))
  );

  posted.length = 0;
  promptBodies.length = 0;
  const outOfOrderChat = loadChat();
  const outOfOrderPending = bridge(outOfOrderChat);
  outOfOrderChat.input.value = "SLOW_HTTP_FAIL first_sent";
  outOfOrderChat.sendBtn.dispatch("click");
  const firstHeld = await nextHeldPrompt();
  outOfOrderChat.input.value = "SLOW_HTTP_FAIL second_sent";
  outOfOrderChat.sendBtn.dispatch("click");
  const secondHeld = await nextHeldPrompt();
  const firstSendPromise = outOfOrderPending[0];
  const secondSendPromise = outOfOrderPending[1];
  secondHeld.res.writeHead(500, { "Content-Type": "application/json" });
  secondHeld.res.end(JSON.stringify({ error: "prompt refused" }));
  await secondSendPromise;
  assert.strictEqual(
    outOfOrderChat.input.value,
    "SLOW_HTTP_FAIL second_sent",
    "later send failing first restores its text first"
  );
  firstHeld.res.writeHead(500, { "Content-Type": "application/json" });
  firstHeld.res.end(JSON.stringify({ error: "prompt refused" }));
  await firstSendPromise;
  assert.strictEqual(
    outOfOrderChat.input.value,
    "SLOW_HTTP_FAIL first_sent\n\nSLOW_HTTP_FAIL second_sent",
    "out-of-order failures are restored in send order"
  );
  assert.strictEqual(userBubbles(outOfOrderChat).length, 0, "both failed bubbles are removed");

  // Leave provider/server state as found.
  provider.post = (type, payload = {}) => posted.push({ type, ...payload });
  provider.ensureReady = sendOriginalEnsureReady;
  provider.refreshInbox = sendOriginalRefreshInbox;
  settings.ui = sendSavedUi;
  provider.forcedNative = sendSavedForcedNative;
  provider.sessionID = sendSavedSessionID;
  provider.serverStopped = sendSavedServerStopped;
  provider.lifecycleEpoch = sendSavedEpoch;
  provider.server.url = sendSavedServer.url;
  provider.server.version = sendSavedServer.version;
  provider.server.password = sendSavedServer.password;
  provider.server.generation = sendSavedServer.generation;
  provider.events?.stop();
  provider.events = null;
  if (provider.permissionTimer) {
    clearInterval(provider.permissionTimer);
    provider.permissionTimer = null;
  }
  for (const response of eventResponses) {
    if (!response.writableEnded) response.end();
  }
  eventResponses = [];

  console.log("    chat extension draft / sendFailed OK");
  console.log("    chat extension MCP picker / stop server OK");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    if (provider) {
      provider.events?.stop();
      if (provider.permissionTimer) clearInterval(provider.permissionTimer);
    }
    for (const response of eventResponses) {
      if (!response.writableEnded) response.end();
    }
    server.close();
    if (typeof server.closeAllConnections === "function") server.closeAllConnections();
    fs.rmSync(tmp, { recursive: true, force: true });
  });
