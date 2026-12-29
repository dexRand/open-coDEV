"use strict";
/*
 * Functional test for local-extension/opencode-chat: loads the real
 * extension.js with a stub `vscode` module against a fake OpenCode server.
 * Run: node scripts/test_chat_extension.js
 */

const assert = require("assert");
const { spawnSync } = require("child_process");
const { EventEmitter } = require("events");
const fs = require("fs");
const http = require("http");
const Module = require("module");
const net = require("net");
const os = require("os");
const path = require("path");
const { PassThrough } = require("stream");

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
let promptResponseID = "";
let interruptCalls = 0;
let permissionReplies = [];
let heldPrompts = [];
let heldPromptResolvers = [];
let eventResponses = [];
let eventFailures = [];
let eventConnects = 0;
let sessionGetStatus = 200;
let sessionLocation = null;
let sessionTime = null;
let historyRows = [];
let historyEventConnects = [];
let historyDelayMs = 0;
let infoDown = false;
let onEventConnect = null;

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
  if (url.pathname === "/api/info") {
    if (infoDown) return send(503, { error: "down" });
    return send(200, { version: infoVersion });
  }
  if (url.pathname === "/api/event") {
    const failure = eventFailures.shift();
    if (failure === "drop") {
      req.socket.destroy();
      return;
    }
    if (failure) return send(failure, { error: "sse" });
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.write(": connected\n\n");
    eventConnects += 1;
    eventResponses.push(res);
    if (onEventConnect) {
      const hook = onEventConnect;
      onEventConnect = null;
      hook(res);
    }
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
    if (sessionGetStatus !== 200) {
      return send(sessionGetStatus, { error: "session" });
    }
    const id = decodeURIComponent(url.pathname.split("/").pop());
    const data = { id, location: { directory: sessionLocation || tmp } };
    if (sessionTime) data.time = sessionTime;
    return send(200, { data });
  }
  if (/^\/api\/session\/[^/]+\/message$/.test(url.pathname) && req.method === "GET") {
    historyEventConnects.push(eventConnects);
    if (historyDelayMs > 0) {
      setTimeout(() => {
        if (!res.writableEnded) send(200, { data: historyRows });
      }, historyDelayMs);
      return;
    }
    return send(200, { data: historyRows });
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
      return send(200, { data: promptResponseID ? { id: promptResponseID } : {} });
    });
    return;
  }
  if (/^\/api\/session\/[^/]+\/interrupt$/.test(url.pathname) && req.method === "POST") {
    interruptCalls += 1;
    return send(200, { data: {} });
  }
  if (
    /^\/api\/session\/[^/]+\/permission\/[^/]+\/reply$/.test(url.pathname) &&
    req.method === "POST"
  ) {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
    });
    req.on("end", () => {
      let body = {};
      try {
        body = raw ? JSON.parse(raw) : {};
      } catch {}
      permissionReplies.push(body);
      return send(200, { data: {} });
    });
    return;
  }
  if (/^\/api\/session\/[^/]+\/inbox$/.test(url.pathname) && req.method === "GET") {
    return send(200, { data: inboxRows });
  }
  if (/^\/api\/session\/[^/]+\/inbox\/[^/]+$/.test(url.pathname) && req.method === "DELETE") {
    return send(204);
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

function assistantText(chat, id) {
  const node = chat.messagesEl.children.find(
    (child) => child.dataset && child.dataset.id === id
  );
  return node && node.children[1] ? node.children[1].textContent : "";
}

async function waitFor(predicate, timeoutMs = 12000, label = "condition") {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`timed out waiting for ${label}`);
}

function sendSse(response, event) {
  response.write(`data: ${JSON.stringify(event)}\n\n`);
}

function writeLocalServer(name, options = {}) {
  const scriptPath = path.join(tmp, `${name}.js`);
  const startsLog = path.join(tmp, `${name}.starts`);
  const startsTimeLog = path.join(tmp, `${name}.times`);
  const failFile = path.join(tmp, `${name}.fail`);
  const eventFailFile = path.join(tmp, `${name}.eventfail`);
  fs.writeFileSync(
    scriptPath,
    `#!${process.execPath}
const fs = require("fs");
const http = require("http");
const startsLog = ${JSON.stringify(startsLog)};
const startsTimeLog = ${JSON.stringify(startsTimeLog)};
const failFile = ${JSON.stringify(failFile)};
const eventFailFile = ${JSON.stringify(eventFailFile)};
const exitDelayMs = ${Number(options.exitDelayMs || 0)};
const healthDelayMs = ${Number(options.healthDelayMs || 0)};
if (exitDelayMs > 0) {
  process.on("SIGTERM", () => setTimeout(() => process.exit(0), exitDelayMs));
}
fs.appendFileSync(startsLog, process.pid + "\\n");
fs.appendFileSync(startsTimeLog, Date.now() + "\\n");
if (${JSON.stringify(Boolean(options.failImmediately))} || fs.existsSync(failFile)) process.exit(1);
const port = Number(process.argv[process.argv.indexOf("--port") + 1]);
const sessions = new Map();
let sessionCounter = 0;
const clients = [];
const readBody = (req) => new Promise((resolve) => {
  let raw = "";
  req.on("data", (chunk) => { raw += chunk; });
  req.on("end", () => resolve(raw));
});
const json = (res, code, body) => {
  res.writeHead(code, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
};
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname === "/api/info") {
    const info = { version: ${JSON.stringify(options.version || "2.5.1")} };
    if (healthDelayMs > 0) {
      setTimeout(() => {
        if (!res.writableEnded) json(res, 200, info);
      }, healthDelayMs);
      return;
    }
    return json(res, 200, info);
  }
  if (url.pathname === "/api/event") {
    if (fs.existsSync(eventFailFile)) return json(res, 500, { error: "sse" });
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.write(": connected\\n\\n");
    clients.push(res);
    req.on("close", () => {
      const index = clients.indexOf(res);
      if (index >= 0) clients.splice(index, 1);
    });
    return;
  }
  if (url.pathname === "/api/test/event" && req.method === "POST") {
    const raw = await readBody(req);
    for (const client of clients) client.write("data: " + raw + "\\n\\n");
    return json(res, 200, { data: {} });
  }
  if (url.pathname === "/api/session" && req.method === "POST") {
    const raw = await readBody(req);
    let body = {};
    try { body = raw ? JSON.parse(raw) : {}; } catch {}
    sessionCounter += 1;
    const id = "local_ses_" + sessionCounter;
    const session = { id, location: body.location || { directory: process.cwd() } };
    sessions.set(id, session);
    return json(res, 200, { data: session });
  }
  if (/^\\/api\\/session\\/[^/]+$/.test(url.pathname) && req.method === "GET") {
    const id = decodeURIComponent(url.pathname.split("/").pop());
    const session = sessions.get(id) || { id, location: { directory: process.cwd() } };
    return json(res, 200, { data: session });
  }
  if (/^\\/api\\/session\\/[^/]+\\/message$/.test(url.pathname) && req.method === "GET") {
    return json(res, 200, { data: [] });
  }
  if (/^\\/api\\/session\\/[^/]+\\/(inbox|permission)$/.test(url.pathname) && req.method === "GET") {
    return json(res, 200, { data: [] });
  }
  if (/^\\/api\\/session\\/[^/]+\\/(prompt|interrupt)$/.test(url.pathname) && req.method === "POST") {
    await readBody(req);
    return json(res, 200, { data: {} });
  }
  if (/^\\/api\\/session\\/[^/]+\\/inbox\\/[^/]+$/.test(url.pathname) && req.method === "DELETE") {
    return json(res, 204);
  }
  if (url.pathname === "/api/mcp") {
    return json(res, 200, { data: [{ name: "fake", status: { status: "connected" } }] });
  }
  if (/^\\/api\\/experimental\\/mcp\\/[^/]+\\/(connect|disconnect)$/.test(url.pathname)) {
    return json(res, 204);
  }
  return json(res, 404, { error: "not found" });
});
server.listen(port, "127.0.0.1");
`,
    { mode: 0o755 }
  );
  return {
    scriptPath,
    startsLog,
    failFile,
    eventFailFile,
    starts: () =>
      fs.existsSync(startsLog)
        ? fs.readFileSync(startsLog, "utf8").trim().split("\n").filter(Boolean)
        : [],
    times: () =>
      fs.existsSync(startsTimeLog)
        ? fs
            .readFileSync(startsTimeLog, "utf8")
            .trim()
            .split("\n")
            .filter(Boolean)
            .map(Number)
        : [],
  };
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const probe = http.createServer();
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const port = probe.address().port;
      probe.close(() => resolve(port));
    });
  });
}

const globalState = {};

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
    globalState: {
      get: (key) => globalState[key],
      update: async (key, value) => {
        globalState[key] = value;
      },
    },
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

  // Versions, also with two digits; the warm-up of the page is off from 2.6.3.
  for (const [version, crash, warm] of [
    ["", false, false],
    ["v2.5.10", false, false],
    ["2.6.0", true, false],
    ["2.6.2", true, false],
    ["2.6.3", false, true],
    ["2.7.0", false, true],
    ["2.10.1", false, true],
    ["3.0.0", false, true],
  ]) {
    provider.server.version = version;
    assert.strictEqual(provider.webCanCrash(), crash, `webCanCrash ${version}`);
    const address = provider.buildSessionUrl("ses_1");
    assert.strictEqual(address.includes("warm=0"), warm, `warm ${version}`);
    assert.ok(address.split("?").length <= 2, address);
  }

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

  // From 2.6.3 the full page stays, without the warm-up, also after a reload.
  provider.server.url = "";
  provider.forcedNative = false;
  infoVersion = "2.7.0";
  messages.length = 0;
  posted.length = 0;
  settings.startInSession = false;
  await provider.ensureWeb(true);
  assert.strictEqual(provider.mode(), "web", "2.7 keeps the web UI");
  assert.ok(!messages.some(([kind]) => kind === "warn"), "no warning on 2.7");
  const firstOpening = () =>
    messages.filter(([, text]) => /first opening/.test(text) && /Keep Waiting/.test(text)).length;
  assert.strictEqual(firstOpening(), 1, "the first opening of a version is announced");
  assert.strictEqual(globalState["opencodeChat.webSeenVersion"], "2.7.0");
  let started = Date.now();
  await provider.ensureWeb(true);
  assert.strictEqual(firstOpening(), 1, "only once");
  assert.ok(Date.now() - started < 1000, "no wait after the first time");
  globalState["opencodeChat.webSeenVersion"] = "2.6.7";
  started = Date.now();
  await Promise.all([provider.ensureWeb(true), provider.ensureWeb(true)]);
  assert.strictEqual(firstOpening(), 2, "again after an update, once for two calls");
  assert.ok(Date.now() - started >= 1400, "the page waits for the message to be seen");
  assert.match(posted.find((item) => item.type === "webUrl").url, /[?&]warm=0/);
  provider.webUrl = provider.buildSessionUrl("ses_open");
  posted.length = 0;
  await provider.ensureWeb(true);
  const reloaded = new URL(posted.find((item) => item.type === "webUrl").url);
  assert.strictEqual(reloaded.searchParams.get("session"), "ses_open", "reload keeps the session");
  for (const name of ["warm", "auth_token"]) {
    assert.ok(reloaded.searchParams.getAll(name).length <= 1, `one ${name}`);
  }
  opened.length = 0;
  await provider.openInTab();
  assert.strictEqual(opened[0][0], "simpleBrowser.show", "2.7 opens Simple Browser");
  // After a restart: the port and the version of now, the session of before.
  for (const [old, id] of [
    ["http://127.0.0.1:1/?session=ses_a%26b&warm=0&auth_token=old", "ses_a&b"],
    ["http://127.0.0.1:1/server/aHR0cA/session/ses_c?auth_token=old", "ses_c"],
    ["http://127.0.0.1:1/?warm=0&auth_token=old", null],
  ]) {
    provider.webUrl = old;
    const now = new URL(provider.currentWebUrl());
    assert.strictEqual(now.origin, new URL(url).origin, old);
    assert.strictEqual(now.searchParams.get("session"), id, old);
    assert.ok(!now.href.includes("old"), "old token gone");
  }
  provider.server.version = "2.5.1";
  provider.webUrl = "http://127.0.0.1:1/?session=ses_d&warm=0";
  assert.match(new URL(provider.currentWebUrl()).pathname, /\/session\/ses_d$/, "2.5 route");
  provider.webUrl = "";
  delete settings.startInSession;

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

  provider.synced = null;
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

  await provider.ensureReady();
  let inboxCalls = 0;
  provider.refreshInbox = async () => {
    inboxCalls += 1;
    throw new Error("inbox boom");
  };
  posted.length = 0;
  promptBodies.length = 0;
  const outputBeforeInbox = outputLines.length;
  await provider.onMessage({ type: "send", text: "accepted prompt", delivery: "queue" });
  assert.strictEqual(
    inboxCalls,
    1,
    "connected send stays on the light path and refreshes the inbox only after the prompt"
  );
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
  provider.synced = null;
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
  provider.synced = null;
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

  provider.synced = null;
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

  // 11. Failed reconnects, reconnection state reload, server configuration
  //     changes and abandoning a start in progress.
  const savedSettings = { ...settings };
  const savedState = {
    sessionID: provider.sessionID,
    running: provider.running,
    serverStopped: provider.serverStopped,
    forcedNative: provider.forcedNative,
    lifecycleEpoch: provider.lifecycleEpoch,
    webUrl: provider.webUrl,
    webSentUrl: provider.webSentUrl,
    serverUrl: provider.server.url,
    serverPassword: provider.server.password,
    serverVersion: provider.server.version,
    serverGeneration: provider.server.generation,
    mcpGeneration: provider.mcpGeneration,
  };
  const localA = writeLocalServer("localserve-a");
  const localB = writeLocalServer("localserve-b");
  const localC = writeLocalServer("localserve-c");
  const missingServer = writeLocalServer("localserve-missing", {
    failImmediately: true,
  });
  const hangServer = path.join(tmp, "localserve-hang");
  fs.writeFileSync(hangServer, "#!/bin/sh\nsleep 30\n", { mode: 0o755 });
  const localDelay = writeLocalServer("localserve-delay", { healthDelayMs: 600 });
  const exitWithStderr = path.join(tmp, "exit-stderr");
  fs.writeFileSync(
    exitWithStderr,
    "#!/bin/sh\nprintf 'ServeError:\\n' >&2\nexit 1\n",
    { mode: 0o755 }
  );
  const slowExit = path.join(tmp, "slow-exit");
  fs.writeFileSync(
    slowExit,
    `#!${process.execPath}\n` +
      'process.on("SIGTERM", () => setTimeout(() => process.exit(0), 250));\n' +
      "setInterval(() => {}, 1000);\n",
    { mode: 0o755 }
  );
  const stopCurrent = async () => {
    const proc = provider.server.proc;
    const exited = proc
      ? new Promise((resolve) => proc.once("exit", resolve))
      : Promise.resolve();
    provider.events?.stop();
    provider.events = null;
    if (provider.permissionTimer) {
      clearInterval(provider.permissionTimer);
      provider.permissionTimer = null;
    }
    provider.server.stop();
    await Promise.race([
      exited,
      new Promise((resolve) => setTimeout(resolve, 1500)),
    ]);
    provider.ready = null;
  };
  const fireConfig = (key) =>
    configListeners.forEach((listener) =>
      listener({ affectsConfiguration: (changed) => changed === key })
    );
  const postLocalEvent = async (event) => {
    const response = await fetch(provider.server.url + "/api/test/event", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(event),
    });
    assert.ok(response.ok, "local fake server accepted the event");
  };
  try {
    // 11a. Remote URL: failed reconnect attempts keep retrying after 2500 ms
    //      (non-OK response and connection error), then reload session state
    //      once after the new stream is open, and post status connected.
    await stopCurrent();
    eventResponses = [];
    eventFailures = [];
    eventConnects = 0;
    sessionGetStatus = 200;
    sessionLocation = null;
    sessionTime = null;
    historyRows = [
      { id: "u_reconnect", type: "user", text: "slow question" },
      { id: "a_reconnect", type: "assistant", content: [{ type: "text", text: "finished reply" }] },
    ];
    historyEventConnects = [];
    settings.ui = "native";
    settings["server.url"] = url;
    settings["server.command"] = fakeOpencode;
    settings["server.autoStart"] = true;
    delete settings["server.password"];
    provider.forcedNative = true;
    provider.serverStopped = false;
    provider.sessionID = "ses_reconnect";
    state["opencodeChat.sessionID"] = "ses_reconnect";
    provider.running = true;
    provider.webUrl = "";
    provider.webSentUrl = "";
    await provider.ensureReady();
    assert.ok(provider.events && provider.events.running, "stream connected over server.url");
    assert.strictEqual(eventConnects, 1);
    assert.ok(provider.permissionTimer, "permission poll running for the active run");

    posted.length = 0;
    provider.running = true;
    provider.post("running", { value: true });
    eventFailures = [500, "drop"];
    historyEventConnects = [];
    for (const response of eventResponses) {
      if (!response.writableEnded) response.end();
    }
    await waitFor(
      () =>
        posted.some(
          (item) =>
            item.type === "history" &&
            item.messages.some((message) => message.text === "finished reply")
        ) &&
        posted.some((item) => item.type === "status" && item.state === "connected"),
      12000,
      "reconnect state reload"
    );
    assert.strictEqual(eventConnects, 2, "stream reconnected without any click");
    assert.strictEqual(provider.running, false, "finished run reloaded as idle");
    assert.ok(
      historyEventConnects.includes(2),
      "history was reloaded after the new stream was open"
    );
    assert.ok(
      posted.some((item) => item.type === "running" && item.value === false),
      "Stop is hidden after the reconnect reload"
    );
    assert.ok(
      posted.some((item) => item.type === "status" && item.state === "connected"),
      "header reports connected after reconnect"
    );
    // The new stream still streams live events.
    const reconnectedStream = eventResponses[eventResponses.length - 1];
    sendSse(reconnectedStream, {
      type: "session.text.delta",
      data: {
        sessionID: "ses_reconnect",
        assistantMessageID: "a_live",
        delta: "live after reconnect",
      },
    });
    await waitFor(
      () =>
        posted.some(
          (item) => item.type === "delta" && item.text === "live after reconnect"
        ),
      2000,
      "live event after reconnect"
    );

    // 11b. ensureSession only replaces the session on 404 or folder mismatch;
    //      any other failure is rethrown without creating a session.
    const sessionBefore = sessionCounter;
    sessionGetStatus = 500;
    await assert.rejects(() => provider.ensureSession(), /HTTP 500/);
    assert.strictEqual(sessionCounter, sessionBefore, "500 does not create a session");
    assert.strictEqual(provider.sessionID, "ses_reconnect");
    const originalJson = provider.server.json;
    provider.server.json = async () => {
      throw new TypeError("fetch failed");
    };
    await assert.rejects(() => provider.ensureSession(), /fetch failed/);
    provider.server.json = originalJson;
    assert.strictEqual(sessionCounter, sessionBefore, "network error does not create a session");
    sessionGetStatus = 404;
    await provider.ensureSession();
    assert.ok(sessionCounter > sessionBefore, "404 creates a session");
    const replacedID = provider.sessionID;
    sessionGetStatus = 200;
    sessionLocation = path.join(tmp, "other-workspace");
    const after404 = sessionCounter;
    await provider.ensureSession();
    assert.ok(sessionCounter > after404, "folder mismatch creates a session");
    assert.notStrictEqual(provider.sessionID, replacedID);
    sessionLocation = null;

    // 11c. Local server configuration changes.
    await stopCurrent();
    delete settings["server.url"];
    delete settings["server.password"];
    delete settings["server.port"];
    settings.ui = "native";
    settings["server.command"] = localA.scriptPath;
    settings["server.autoStart"] = true;
    provider.forcedNative = true;
    provider.serverStopped = false;
    provider.sessionID = "";
    state["opencodeChat.sessionID"] = "";
    provider.running = false;
    await provider.ensureReady();
    assert.strictEqual(localA.starts().length, 1, "local server started once");
    assert.ok(provider.events && provider.events.running, "local event stream running");

    // Changing server.password with server.url empty must not stop the local
    // server or its event stream.
    const procBeforePassword = provider.server.proc;
    const eventsBeforePassword = provider.events;
    const urlBeforePassword = provider.server.url;
    settings["server.password"] = "ignored-for-local";
    fireConfig("opencodeChat.server.password");
    assert.strictEqual(provider.server.proc, procBeforePassword, "local process kept");
    assert.strictEqual(provider.server.url, urlBeforePassword, "local url kept");
    assert.strictEqual(provider.events, eventsBeforePassword, "local event stream kept");
    assert.ok(provider.events.running, "local event stream still running");
    delete settings["server.password"];

    // ui and webOnNewServers changes keep the server and stream running, clear
    // webUrl/webSentUrl even without a view, and reset forcedNative.
    provider.webUrl = "http://old/web";
    provider.webSentUrl = "http://old/sent";
    provider.forcedNative = true;
    fireConfig("opencodeChat.ui");
    assert.strictEqual(provider.server.proc, procBeforePassword, "ui change keeps process");
    assert.strictEqual(provider.server.url, urlBeforePassword, "ui change keeps url");
    assert.strictEqual(provider.events, eventsBeforePassword, "ui change keeps event stream");
    assert.ok(provider.events.running, "ui change keeps event stream running");
    assert.strictEqual(provider.webUrl, "", "ui change clears webUrl without a view");
    assert.strictEqual(provider.webSentUrl, "", "ui change clears webSentUrl without a view");
    assert.strictEqual(provider.forcedNative, false, "ui change resets forcedNative");
    provider.webUrl = "http://old/web";
    provider.webSentUrl = "http://old/sent";
    provider.forcedNative = true;
    fireConfig("opencodeChat.webOnNewServers");
    assert.strictEqual(provider.server.proc, procBeforePassword, "webOnNewServers keeps process");
    assert.strictEqual(provider.events, eventsBeforePassword, "webOnNewServers keeps stream");
    assert.ok(provider.events.running, "webOnNewServers keeps stream running");
    assert.strictEqual(provider.webUrl, "");
    assert.strictEqual(provider.webSentUrl, "");
    provider.forcedNative = true;

    // Changing server.command stops the old local process and starts the new
    // command once the view is ready again.
    const oldCommandProc = provider.server.proc;
    settings["server.command"] = localB.scriptPath;
    fireConfig("opencodeChat.server.command");
    assert.strictEqual(provider.events, null, "command change stops the event stream");
    assert.strictEqual(provider.ready, null);
    await waitFor(
      () => oldCommandProc.exitCode !== null || oldCommandProc.signalCode !== null,
      4000,
      "old command process termination"
    );
    assert.strictEqual(localB.starts().length, 0, "new command waits for ready");
    await provider.onMessage({ type: "ready" });
    assert.strictEqual(localB.starts().length, 1, "new command started");
    assert.ok(provider.events && provider.events.running, "new command stream running");

    // Setting server.url to another running server terminates the spawned
    // process, clears webUrl/webSentUrl without a view, and uses the new server.
    eventFailures = [];
    eventConnects = 0;
    sessionGetStatus = 200;
    sessionLocation = null;
    sessionTime = null;
    historyRows = [];
    const localProcForUrl = provider.server.proc;
    provider.webUrl = "http://old/web";
    provider.webSentUrl = "http://old/sent";
    settings["server.url"] = url;
    fireConfig("opencodeChat.server.url");
    assert.strictEqual(provider.events, null, "url change stops the local event stream");
    assert.strictEqual(provider.server.url, "", "url change clears server url");
    assert.strictEqual(provider.webUrl, "", "url change clears webUrl without a view");
    assert.strictEqual(provider.webSentUrl, "", "url change clears webSentUrl without a view");
    await waitFor(
      () => localProcForUrl.exitCode !== null || localProcForUrl.signalCode !== null,
      4000,
      "local process terminated when switching to server.url"
    );
    await provider.onMessage({ type: "ready" });
    assert.strictEqual(provider.server.url, url, "uses the new server.url");
    assert.ok(provider.events && provider.events.running, "event stream attached to new server");
    posted.length = 0;
    promptBodies.length = 0;
    await provider.onMessage({ type: "send", text: "to new server", delivery: "queue" });
    assert.ok(promptBodies.some((body) => body.text === "to new server"));
    const newServerStream = eventResponses[eventResponses.length - 1];
    sendSse(newServerStream, {
      type: "session.text.delta",
      data: {
        sessionID: provider.sessionID,
        assistantMessageID: "a_new",
        delta: "reply from new server",
      },
    });
    await waitFor(
      () =>
        posted.some(
          (item) => item.type === "delta" && item.text === "reply from new server"
        ),
      2000,
      "reply from new server"
    );

    // Clearing server.url starts and uses a local server instead.
    posted.length = 0;
    const remoteEventsBeforeClear = provider.events;
    settings["server.url"] = "";
    fireConfig("opencodeChat.server.url");
    assert.strictEqual(remoteEventsBeforeClear.running, false, "old remote stream stopped");
    assert.strictEqual(provider.events, null);
    assert.strictEqual(provider.server.url, "");
    const localBStarts = localB.starts().length;
    await provider.onMessage({ type: "ready" });
    assert.ok(provider.server.url.startsWith("http://127.0.0.1:"), "local server used after clearing url");
    assert.strictEqual(localB.starts().length, localBStarts + 1, "local command started");
    assert.ok(provider.events && provider.events.running, "local stream running after clearing url");
    posted.length = 0;
    await postLocalEvent({
      type: "session.text.delta",
      data: {
        sessionID: provider.sessionID,
        assistantMessageID: "a_local",
        delta: "reply from local server",
      },
    });
    await waitFor(
      () =>
        posted.some(
          (item) => item.type === "delta" && item.text === "reply from local server"
        ),
      2000,
      "reply from local server"
    );

    // Changing server.password stops/resets when server.url is set.
    const localProcBeforeRemote = provider.server.proc;
    settings["server.url"] = url;
    fireConfig("opencodeChat.server.url");
    await waitFor(
      () =>
        localProcBeforeRemote.exitCode !== null ||
        localProcBeforeRemote.signalCode !== null,
      4000,
      "local process stopped before password test"
    );
    await provider.onMessage({ type: "ready" });
    assert.strictEqual(provider.server.url, url);
    const remoteEventsBeforePassword = provider.events;
    settings["server.password"] = "new-remote-password";
    fireConfig("opencodeChat.server.password");
    assert.strictEqual(remoteEventsBeforePassword.running, false, "password change stops stream");
    assert.strictEqual(provider.events, null);
    assert.strictEqual(provider.server.url, "", "password change clears url");
    assert.strictEqual(provider.ready, null);
    provider.webUrl = "http://old/web";
    provider.webSentUrl = "http://old/sent";
    settings["server.password"] = "new-remote-password-2";
    fireConfig("opencodeChat.server.password");
    assert.strictEqual(provider.webUrl, "", "password reset clears webUrl without a view");
    assert.strictEqual(provider.webSentUrl, "", "password reset clears webSentUrl without a view");
    await provider.onMessage({ type: "ready" });
    assert.strictEqual(provider.server.url, url);
    assert.strictEqual(provider.server.password, "new-remote-password-2", "new password applied");
    assert.ok(provider.events && provider.events.running);
    delete settings["server.password"];

    // 11d. A configuration change abandons a pending ensureReady/start promptly
    //      and the old start does not latch a stale url, stream or status.
    await stopCurrent();
    posted.length = 0;
    settings["server.url"] = "";
    settings["server.command"] = hangServer;
    settings["server.autoStart"] = true;
    provider.forcedNative = true;
    provider.serverStopped = false;
    provider.sessionID = "ses_pending";
    state["opencodeChat.sessionID"] = "ses_pending";
    const pendingReady = provider.ensureReady();
    await waitFor(() => Boolean(provider.server.proc), 4000, "hanging server spawn");
    const hangProc = provider.server.proc;
    const startedReset = Date.now();
    posted.length = 0;
    settings["server.url"] = url;
    fireConfig("opencodeChat.server.url");
    await pendingReady;
    assert.ok(
      Date.now() - startedReset < 2000,
      "pending ensureReady settled promptly after config change"
    );
    await waitFor(
      () => hangProc.exitCode !== null || hangProc.signalCode !== null,
      4000,
      "abandoned hanging process killed"
    );
    assert.strictEqual(provider.events, null, "abandoned start did not open a stream");
    assert.strictEqual(provider.server.url, "", "abandoned start did not latch its url");
    assert.ok(
      !posted.some((item) => item.type === "status" && item.state === "connected"),
      "abandoned start did not post connected"
    );
    await provider.ensureReady();
    assert.strictEqual(provider.server.url, url, "new start uses the new url");
    assert.ok(provider.events && provider.events.running);

    // A spawned process that exits before healthy fails the health wait
    // promptly instead of waiting the full 45 s.
    await stopCurrent();
    settings["server.url"] = "";
    settings["server.command"] = missingServer.scriptPath;
    settings["server.autoStart"] = true;
    const missingBefore = missingServer.starts().length;
    const missingStarted = Date.now();
    await assert.rejects(
      () => provider.server.ensure(),
      (error) => {
        assert.strictEqual(
          error.message,
          "The OpenCode server exited during start (code 1). Details in Output → OpenCode Chat."
        );
        return true;
      }
    );
    assert.ok(
      Date.now() - missingStarted < 3000,
      "a process exiting before healthy does not wait 45 s"
    );
    assert.ok(missingServer.starts().length > missingBefore);

    // 11e. A failed automatic local restart while a run is active stops the
    //      stream, clears running and the permission poll, posts error and does
    //      not respawn servers in a loop; ↻ recovers and replies stream again.
    await stopCurrent();
    posted.length = 0;
    delete settings["server.url"];
    delete settings["server.password"];
    settings.ui = "native";
    settings["server.command"] = localC.scriptPath;
    settings["server.autoStart"] = true;
    provider.forcedNative = true;
    provider.serverStopped = false;
    provider.sessionID = "";
    state["opencodeChat.sessionID"] = "";
    provider.running = false;
    await provider.ensureReady();
    assert.strictEqual(localC.starts().length, 1);
    assert.ok(provider.permissionTimer, "permission timer started");
    provider.onEvent({
      type: "session.execution.started",
      data: { sessionID: provider.sessionID },
    });
    assert.strictEqual(provider.running, true, "run active before crash");
    fs.writeFileSync(localC.failFile, "fail next start\n");
    posted.length = 0;
    const crashedProc = provider.server.proc;
    process.kill(crashedProc.pid, "SIGTERM");
    await waitFor(
      () => crashedProc.exitCode !== null || crashedProc.signalCode !== null,
      4000,
      "local process crash"
    );
    await waitFor(
      () =>
        provider.events === null &&
        provider.running === false &&
        provider.permissionTimer === null,
      8000,
      "failed automatic local restart"
    );
    assert.strictEqual(localC.starts().length, 2, "single automatic restart attempt");
    assert.ok(
      posted.some((item) => item.type === "running" && item.value === false),
      "Stop is hidden when the automatic restart fails"
    );
    assert.ok(
      posted.some((item) => item.type === "status" && item.state === "error"),
      "header shows error when the automatic restart fails"
    );
    await new Promise((resolve) => setTimeout(resolve, 3000));
    assert.strictEqual(localC.starts().length, 2, "no respawn loop after the failed restart");
    assert.strictEqual(provider.events, null);
    assert.strictEqual(provider.running, false);
    assert.strictEqual(provider.permissionTimer, null);
    fs.rmSync(localC.failFile, { force: true });
    posted.length = 0;
    await provider.onMessage({ type: "restartServer" });
    assert.strictEqual(localC.starts().length, 3, "↻ started a fresh local server");
    assert.ok(provider.events && provider.events.running, "stream restored after ↻");
    assert.ok(
      posted.some((item) => item.type === "status" && item.state === "connected"),
      "header connected after ↻"
    );
    posted.length = 0;
    await provider.onMessage({ type: "send", text: "after restart", delivery: "queue" });
    await postLocalEvent({
      type: "session.text.delta",
      data: {
        sessionID: provider.sessionID,
        assistantMessageID: "a_restart",
        delta: "reply after restart",
      },
    });
    await waitFor(
      () =>
        posted.some(
          (item) => item.type === "delta" && item.text === "reply after restart"
        ),
      2000,
      "reply after restart"
    );

    // A message sent at the very moment the server dies starts a new one.
    for (let i = 0; i < 3; i++) {
      const dying = provider.server.proc;
      posted.length = 0;
      process.kill(dying.pid, "SIGKILL");
      await provider.send(`at the crash ${i}`);
      assert.ok(!posted.some((item) => item.type === "sendFailed"), `sent at the crash ${i}`);
      assert.ok(posted.some((item) => item.type === "userMessage"), `shown ${i}`);
      assert.notStrictEqual(provider.server.proc, dying, `new server ${i}`);
    }
    await waitFor(
      () => posted.some((item) => item.type === "status" && item.state === "connected"),
      8000,
      "connected after the crash"
    );
  } finally {
    await stopCurrent();
    provider.server.url = savedState.serverUrl;
    provider.server.password = savedState.serverPassword;
    provider.server.version = savedState.serverVersion;
    provider.server.generation = savedState.serverGeneration;
    provider.mcpGeneration = savedState.mcpGeneration;
    provider.sessionID = savedState.sessionID;
    provider.running = savedState.running;
    provider.serverStopped = savedState.serverStopped;
    provider.forcedNative = savedState.forcedNative;
    provider.lifecycleEpoch = savedState.lifecycleEpoch;
    provider.webUrl = savedState.webUrl;
    provider.webSentUrl = savedState.webSentUrl;
    provider.ready = null;
    for (const key of Object.keys(settings)) delete settings[key];
    Object.assign(settings, savedSettings);
    eventFailures = [];
    eventConnects = 0;
    sessionGetStatus = 200;
    sessionLocation = null;
    sessionTime = null;
    historyRows = [];
    historyEventConnects = [];
    for (const response of eventResponses) {
      if (!response.writableEnded) response.end();
    }
    eventResponses = [];
  }

  // 12. Stream-open recovery, reconciling text deltas during the reconnect
  //     reload, a real outage, config change while stopped with Srv off, and
  //     failed-start process cleanup.
  const savedSettings2 = { ...settings };
  const savedState2 = {
    view: provider.view,
    post: provider.post,
    sessionID: provider.sessionID,
    running: provider.running,
    serverStopped: provider.serverStopped,
    forcedNative: provider.forcedNative,
    lifecycleEpoch: provider.lifecycleEpoch,
    webUrl: provider.webUrl,
    webSentUrl: provider.webSentUrl,
    serverUrl: provider.server.url,
    serverPassword: provider.server.password,
    serverVersion: provider.server.version,
    serverGeneration: provider.server.generation,
    mcpGeneration: provider.mcpGeneration,
    reconcileText: provider.reconcileText,
    warningAnswer,
  };
  const localStopped = writeLocalServer("localserve-stopped");
  const cleanupHangPids = path.join(tmp, "cleanup-hang.pids");
  const cleanupHang = path.join(tmp, "cleanup-hang");
  fs.writeFileSync(
    cleanupHang,
    `#!/bin/sh\necho $$ >> ${JSON.stringify(cleanupHangPids)}\nsleep 30\n`,
    { mode: 0o755 }
  );
  let recoverTimer = null;
  try {
    // 12a. A delta that lands during the delayed reconnect history reload is
    //      reconciled against the snapshot: the real chat.js shows it once,
    //      and a later uncovered delta still appears.
    await stopCurrent();
    eventResponses = [];
    eventFailures = [];
    eventConnects = 0;
    sessionGetStatus = 200;
    sessionLocation = null;
    sessionTime = { busy: 10, idle: 5 };
    historyRows = [
      { id: "u_rec", type: "user", text: "question" },
      {
        id: "a_rec",
        type: "assistant",
        content: [{ type: "text", text: "hello " }],
      },
    ];
    historyEventConnects = [];
    historyDelayMs = 0;
    infoDown = false;
    onEventConnect = null;
    settings.ui = "native";
    settings["server.url"] = url;
    settings["server.command"] = fakeOpencode;
    settings["server.autoStart"] = true;
    delete settings["server.password"];
    provider.forcedNative = true;
    provider.serverStopped = false;
    provider.sessionID = "ses_reconcile";
    state["opencodeChat.sessionID"] = "ses_reconcile";
    provider.running = true;
    provider.reconcileText = null;
    await provider.ensureReady();
    const reconcileChat = loadChat();
    const savedPost = provider.post;
    provider.post = (type, payload = {}) => {
      posted.push({ type, ...payload });
      reconcileChat.receive({ type, ...payload });
    };
    posted.length = 0;
    historyDelayMs = 150;
    onEventConnect = (streamRes) => {
      setTimeout(() => {
        historyRows = [
          { id: "u_rec", type: "user", text: "question" },
          {
            id: "a_rec",
            type: "assistant",
            content: [{ type: "text", text: "hello world" }],
          },
        ];
        sendSse(streamRes, {
          type: "session.text.delta",
          data: { assistantMessageID: "a_rec", delta: "hello world" },
        });
      }, 30);
    };
    for (const response of eventResponses) {
      if (!response.writableEnded) response.end();
    }
    await waitFor(
      () =>
        eventConnects === 2 &&
        posted.some((item) => item.type === "status" && item.state === "connected"),
      6000,
      "reconnect with delayed history"
    );
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.strictEqual(
      assistantText(reconcileChat, "a_rec"),
      "hello world",
      "rendered assistant text is not duplicated after the reconnect reload"
    );
    posted.length = 0;
    sendSse(eventResponses[eventResponses.length - 1], {
      type: "session.text.delta",
      data: { assistantMessageID: "a_rec", delta: "!" },
    });
    await waitFor(
      () => assistantText(reconcileChat, "a_rec") === "hello world!",
      2000,
      "uncovered delta after reconnect reload"
    );
    assert.ok(
      posted.some((item) => item.type === "delta" && item.text === "!"),
      "only the uncovered remainder is applied"
    );
    provider.post = savedPost;
    historyDelayMs = 0;
    onEventConnect = null;

    // 12b. If the very first SSE attempt fails while the server and history
    //      are up, ensureReady must not post connected; the successful retry
    //      reloads session state and posts connected only once open.
    await stopCurrent();
    eventResponses = [];
    eventFailures = [500];
    eventConnects = 0;
    sessionGetStatus = 200;
    sessionLocation = null;
    sessionTime = null;
    historyRows = [];
    historyEventConnects = [];
    historyDelayMs = 0;
    infoDown = false;
    onEventConnect = null;
    settings.ui = "native";
    settings["server.url"] = url;
    settings["server.command"] = fakeOpencode;
    settings["server.autoStart"] = true;
    delete settings["server.password"];
    provider.forcedNative = true;
    provider.serverStopped = false;
    provider.sessionID = "ses_first_fail";
    state["opencodeChat.sessionID"] = "ses_first_fail";
    provider.running = true;
    provider.reconcileText = null;
    posted.length = 0;
    await assert.rejects(() => provider.ensureReady(), /SSE HTTP 500/);
    assert.strictEqual(eventConnects, 0, "first SSE attempt failed");
    assert.ok(provider.events && provider.events.running, "remote stream keeps retrying");
    assert.ok(
      !posted.some((item) => item.type === "status" && item.state === "connected"),
      "no connected status before the stream is open"
    );
    assert.ok(
      posted.some((item) => item.type === "status" && item.state === "error"),
      "header reports error until the stream opens"
    );
    historyRows = [
      { id: "u_gap", type: "user", text: "gap question" },
      {
        id: "a_gap",
        type: "assistant",
        content: [{ type: "text", text: "gap answer" }],
      },
    ];
    provider.running = true;
    await waitFor(
      () =>
        eventConnects === 1 &&
        posted.some(
          (item) =>
            item.type === "history" &&
            item.messages.some((message) => message.text === "gap answer")
        ) &&
        posted.some((item) => item.type === "status" && item.state === "connected"),
      6000,
      "first SSE retry recovery"
    );
    assert.ok(historyEventConnects.includes(1), "history reloaded after the stream opened");
    assert.ok(
      posted.some((item) => item.type === "running" && item.value === false),
      "finished run in the gap reloads as idle"
    );
    assert.strictEqual(
      posted.filter((item) => item.type === "status" && item.state === "connected").length,
      1,
      "connected is posted once after the stream is actually open"
    );
    assert.ok(provider.events && provider.events.running);
    // A send after the retry opens must not hit the stale first-attempt error:
    // the session is already synced, so it uses the light path without
    // reloading history and reports connected, not error.
    posted.length = 0;
    promptBodies.length = 0;
    historyEventConnects = [];
    await provider.onMessage({
      type: "send",
      text: "after first fail",
      delivery: "queue",
    });
    assert.ok(promptBodies.some((body) => body.text === "after first fail"));
    assert.strictEqual(
      historyEventConnects.length,
      0,
      "connected send after recovery does not reload history"
    );
    assert.ok(
      posted.some((item) => item.type === "status" && item.state === "connected"),
      "send after recovery reports connected"
    );
    assert.ok(
      !posted.some((item) => item.type === "status" && item.state === "error"),
      "stale first-attempt error is cleared after the stream opens"
    );

    // 12c. A real-ish outage: both /api/info and SSE drop briefly, then
    //      recover; after reconnect a message streams deltas normally.
    posted.length = 0;
    const beforeOutageConnects = eventConnects;
    infoDown = true;
    recoverTimer = setTimeout(() => {
      infoDown = false;
      recoverTimer = null;
    }, 2800);
    for (const response of eventResponses) {
      if (!response.writableEnded) response.end();
    }
    await waitFor(
      () => eventConnects === beforeOutageConnects + 1,
      7000,
      "reconnect after info outage"
    );
    if (recoverTimer) clearTimeout(recoverTimer);
    recoverTimer = null;
    infoDown = false;
    await waitFor(
      () => posted.some((item) => item.type === "status" && item.state === "connected"),
      2000,
      "connected after info outage"
    );
    posted.length = 0;
    promptBodies.length = 0;
    await provider.onMessage({
      type: "send",
      text: "message after outage",
      delivery: "queue",
    });
    assert.ok(promptBodies.some((body) => body.text === "message after outage"));
    const outageStream = eventResponses[eventResponses.length - 1];
    sendSse(outageStream, {
      type: "session.text.started",
      data: { sessionID: provider.sessionID, assistantMessageID: "a_outage" },
    });
    sendSse(outageStream, {
      type: "session.text.delta",
      data: { sessionID: provider.sessionID, assistantMessageID: "a_outage", delta: "streamed " },
    });
    sendSse(outageStream, {
      type: "session.text.delta",
      data: { sessionID: provider.sessionID, assistantMessageID: "a_outage", delta: "reply" },
    });
    await waitFor(
      () =>
        posted
          .filter((item) => item.type === "delta")
          .map((item) => item.text)
          .join("") === "streamed reply",
      2000,
      "streaming deltas after outage"
    );

    // 12d. Config change while stopped with Srv off: the webview ready
    //      reconnects using the new settings.
    await stopCurrent();
    delete settings["server.url"];
    delete settings["server.password"];
    settings.ui = "native";
    settings["server.command"] = localStopped.scriptPath;
    settings["server.autoStart"] = true;
    provider.forcedNative = true;
    provider.serverStopped = false;
    provider.sessionID = "";
    state["opencodeChat.sessionID"] = "";
    provider.running = false;
    provider.reconcileText = null;
    let readyHandler = null;
    const viewMessages = [];
    const fakeView = {
      webview: {
        options: {},
        cspSource: "vscode-webview:",
        html: "",
        asWebviewUri: (uri) => ({
          toString: () => "vscode-webview://" + uri.fsPath,
        }),
        postMessage: (message) => viewMessages.push(message),
        onDidReceiveMessage: (handler) => {
          readyHandler = handler;
          return { dispose() {} };
        },
      },
      onDidDispose: () => ({ dispose() {} }),
    };
    provider.resolveWebviewView(fakeView);
    assert.ok(readyHandler, "webview message handler registered");
    await provider.ensureReady();
    assert.strictEqual(localStopped.starts().length, 1);
    assert.ok(provider.events && provider.events.running);
    const htmlBefore = fakeView.webview.html;
    const previousWarning = warningAnswer;
    warningAnswer = (rest) =>
      rest.includes("Stop chat server") ? "Stop chat server" : undefined;
    settings["server.command"] = fakeOpencode;
    await provider.stopServer();
    warningAnswer = previousWarning;
    assert.strictEqual(provider.serverStopped, true, "stopped with Srv off");
    assert.strictEqual(provider.events, null);
    eventFailures = [];
    eventConnects = 0;
    infoDown = false;
    sessionGetStatus = 200;
    sessionLocation = null;
    sessionTime = null;
    historyRows = [];
    settings["server.url"] = url;
    provider.webUrl = "http://old/web";
    provider.webSentUrl = "http://old/sent";
    fireConfig("opencodeChat.server.url");
    assert.strictEqual(provider.serverStopped, true, "config change keeps stopped until ready");
    assert.strictEqual(provider.events, null);
    assert.strictEqual(provider.server.url, "");
    assert.strictEqual(provider.webUrl, "");
    assert.strictEqual(provider.webSentUrl, "");
    assert.notStrictEqual(fakeView.webview.html, htmlBefore, "view html reloaded");
    posted.length = 0;
    await readyHandler({ type: "ready" });
    assert.strictEqual(provider.serverStopped, false, "ready clears stopped state");
    assert.strictEqual(provider.server.url, url, "ready reconnects with the new url");
    assert.ok(provider.events && provider.events.running, "stream opened after ready");
    assert.ok(
      posted.some((item) => item.type === "status" && item.state === "connected"),
      "connected after ready with new settings"
    );
    assert.strictEqual(localStopped.starts().length, 1, "old local command not restarted");

    // 12e. A failed health wait (timeout/abort/early exit) terminates the
    //      spawned process and clears proc/url/password.
    await stopCurrent();
    provider.view = null;
    delete settings["server.url"];
    delete settings["server.password"];
    settings.ui = "native";
    settings["server.command"] = cleanupHang;
    settings["server.autoStart"] = true;
    provider.forcedNative = true;
    provider.serverStopped = false;
    provider.server.stop();
    const originalWaitForHealth = provider.server.waitForHealth;
    provider.server.waitForHealth = async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
      throw new Error("health timeout");
    };
    try {
      await assert.rejects(() => provider.server.ensure(), /health timeout/);
    } finally {
      provider.server.waitForHealth = originalWaitForHealth;
    }
    assert.strictEqual(provider.server.proc, null, "failed start clears proc");
    assert.strictEqual(provider.server.url, "", "failed start clears url");
    assert.strictEqual(provider.server.password, "", "failed start clears password");
    await waitFor(
      () =>
        fs.existsSync(cleanupHangPids) &&
        fs.readFileSync(cleanupHangPids, "utf8").trim().length > 0,
      2000,
      "cleanup hang pid recorded"
    );
    const cleanupPids = fs
      .readFileSync(cleanupHangPids, "utf8")
      .trim()
      .split("\n")
      .map(Number)
      .filter(Boolean);
    const cleanupPid = cleanupPids[cleanupPids.length - 1];
    await waitFor(
      () => {
        try {
          process.kill(cleanupPid, 0);
          return false;
        } catch {
          return true;
        }
      },
      3000,
      "failed health wait terminates the spawned process"
    );

    // 12f. Local server whose first SSE open fails: the failed stream is
    //      cleared, the run state reset, and a send is rejected instead of
    //      posting a prompt with no stream to receive the reply.
    await stopCurrent();
    fs.writeFileSync(localStopped.eventFailFile, "1");
    delete settings["server.url"];
    delete settings["server.password"];
    settings.ui = "native";
    settings["server.command"] = localStopped.scriptPath;
    settings["server.autoStart"] = true;
    provider.forcedNative = true;
    provider.serverStopped = false;
    provider.sessionID = "";
    state["opencodeChat.sessionID"] = "";
    provider.running = true;
    provider.reconcileText = null;
    provider.permissionTimer = setInterval(() => {}, 1000);
    posted.length = 0;
    await assert.rejects(() => provider.ensureReady(), /SSE HTTP 500/);
    assert.strictEqual(provider.events, null, "failed local stream is cleared");
    assert.strictEqual(provider.running, false, "failed local stream stops the run state");
    assert.strictEqual(provider.permissionTimer, null, "permission poll stopped");
    assert.ok(
      posted.some((item) => item.type === "status" && item.state === "error"),
      "header reports error when the local stream cannot open"
    );
    posted.length = 0;
    await provider.onMessage({
      type: "send",
      text: "must not send",
      delivery: "queue",
    });
    assert.ok(posted.some((item) => item.type === "sendFailed"), "send rejected");
    assert.ok(
      !posted.some((item) => item.type === "userMessage"),
      "prompt not accepted without a live stream"
    );
    fs.unlinkSync(localStopped.eventFailFile);

    // 12g. Start failures and stops during start report promptly and leave
    //      the server in a clean state.
    const resetForLocalStart = () => {
      provider.events?.stop();
      provider.events = null;
      if (provider.permissionTimer) {
        clearInterval(provider.permissionTimer);
        provider.permissionTimer = null;
      }
      delete settings["server.url"];
      delete settings["server.password"];
      delete settings["server.port"];
      settings.ui = "native";
      settings["server.autoStart"] = true;
      provider.forcedNative = true;
      provider.serverStopped = false;
      provider.running = false;
      provider.synced = null;
      provider.ready = null;
      provider.sessionID = "";
      state["opencodeChat.sessionID"] = "";
    };

    // Missing command: exact prompt error naming the command, then ↻ recovers.
    await stopCurrent();
    resetForLocalStart();
    const missingCommand = path.join(tmp, "opencode-does-not-exist");
    settings["server.command"] = missingCommand;
    posted.length = 0;
    const missingCommandAt = Date.now();
    await provider.onMessage({ type: "ready" });
    assert.ok(
      Date.now() - missingCommandAt < 2000,
      "missing command error arrives within 2 s"
    );
    const missingStatuses = posted.filter(
      (item) => item.type === "status" && item.state === "error"
    );
    assert.strictEqual(missingStatuses.length, 1, "missing command posts one status error");
    assert.strictEqual(
      missingStatuses[0].detail,
      `Could not run "${missingCommand}": spawn ${missingCommand} ENOENT. Check opencodeChat.server.command.`
    );
    assert.ok(
      !posted.some(
        (item) =>
          item.type === "status" &&
          /Server OpenCode terminato/.test(item.detail || "")
      ),
      "missing command does not post a terminate status"
    );
    assert.strictEqual(provider.server.proc, null, "missing command clears proc");
    assert.strictEqual(provider.server.url, "", "missing command clears url");
    assert.strictEqual(provider.server.password, "", "missing command clears password");
    settings["server.command"] = localA.scriptPath;
    const localAStartsBeforeRetry = localA.starts().length;
    posted.length = 0;
    await provider.onMessage({ type: "retry" });
    assert.ok(
      localA.starts().length > localAStartsBeforeRetry,
      "↻ after a missing command starts a new process"
    );
    assert.ok(provider.events && provider.events.running, "stream open after ↻");
    assert.ok(
      posted.some((item) => item.type === "status" && item.state === "connected"),
      "connected after ↻ fixes the missing command"
    );

    // Fixed port already in use: the process exits with stderr and the error
    // includes the port; one error, no URL parse noise, then ↻ recovers.
    await stopCurrent();
    resetForLocalStart();
    settings["server.command"] = exitWithStderr;
    const heldSockets = [];
    const portHolder = net.createServer((socket) => {
      heldSockets.push(socket);
      socket.on("error", () => {});
    });
    await new Promise((resolve) => portHolder.listen(0, "127.0.0.1", resolve));
    const occupiedPort = portHolder.address().port;
    settings["server.port"] = occupiedPort;
    try {
      posted.length = 0;
      const exitAt = Date.now();
      await provider.onMessage({ type: "ready" });
      assert.ok(Date.now() - exitAt < 2000, "early exit error arrives within 2 s");
      const exitStatuses = posted.filter(
        (item) => item.type === "status" && item.state === "error"
      );
      assert.strictEqual(exitStatuses.length, 1, "early exit posts one status error");
      assert.strictEqual(
        exitStatuses[0].detail,
        `The OpenCode server exited during start (code 1): ServeError:. Details in Output → OpenCode Chat. Port ${occupiedPort} may already be in use (opencodeChat.server.port).`
      );
      assert.ok(
        !posted.some((item) => JSON.stringify(item).includes("Failed to parse URL")),
        "no Failed to parse URL message"
      );
      assert.ok(
        !posted.some(
          (item) =>
            item.type === "status" &&
            /Server OpenCode terminato/.test(item.detail || "")
        ),
        "early exit does not also post Server OpenCode terminato."
      );
      assert.strictEqual(provider.server.proc, null, "early exit clears proc");
      assert.strictEqual(provider.server.url, "", "early exit clears url");
      assert.strictEqual(provider.server.password, "", "early exit clears password");
    } finally {
      for (const socket of heldSockets) socket.destroy();
      await new Promise((resolve) => portHolder.close(resolve));
    }
    delete settings["server.port"];
    settings["server.command"] = localA.scriptPath;
    const portRetryBefore = localA.starts().length;
    posted.length = 0;
    await provider.onMessage({ type: "retry" });
    assert.ok(localA.starts().length > portRetryBefore, "↻ after port failure starts a process");
    assert.ok(
      posted.some((item) => item.type === "status" && item.state === "connected"),
      "connected after ↻ fixes the port"
    );

    // Health fetch timeout and abort on a listener that accepts and stays silent.
    {
      await stopCurrent();
      provider.events?.stop();
      provider.events = null;
      if (provider.permissionTimer) {
        clearInterval(provider.permissionTimer);
        provider.permissionTimer = null;
      }
      const silentSockets = [];
      const silentServer = net.createServer((socket) => {
        silentSockets.push(socket);
        socket.on("error", () => {});
      });
      await new Promise((resolve) => silentServer.listen(0, "127.0.0.1", resolve));
      const silentUrl = `http://127.0.0.1:${silentServer.address().port}`;
      const savedHealthUrl = provider.server.url;
      const savedSettingsUrl = settings["server.url"];
      try {
        provider.server.url = silentUrl;
        const timeoutAt = Date.now();
        await assert.rejects(
          () => provider.server.waitForHealth(250),
          (error) => {
            assert.match(error.message, /^OpenCode non risponde \(.*\)\. Controlla il comando opencodeChat\.server\.command\.$/);
            return true;
          },
          "silent listener hits the health timeout"
        );
        assert.ok(
          Date.now() - timeoutAt < 2000,
          "silent listener does not hang past the bounded timeout"
        );
        const abortController = new AbortController();
        setTimeout(() => abortController.abort(new Error("stop during health")), 80);
        const abortAt = Date.now();
        await assert.rejects(
          () => provider.server.waitForHealth(5000, { signal: abortController.signal }),
          /stop during health/
        );
        assert.ok(
          Date.now() - abortAt < 1000,
          "in-flight health fetch aborts promptly on signal"
        );

        // The configured-url 8 s wait honours stop() while a fetch is pending.
        settings["server.url"] = silentUrl;
        delete settings["server.password"];
        provider.server.stop();
        const configuredAt = Date.now();
        const configuredStart = provider.server.ensure();
        setTimeout(() => provider.server.stop(), 80);
        await assert.rejects(() => configuredStart, /annullato/);
        assert.ok(
          Date.now() - configuredAt < 1500,
          "configured-url health wait aborts on stop"
        );

        // Stderr that arrives shortly after exit is waited for and included;
        // an empty stderr is omitted from the message.
        provider.server.url = silentUrl;
        const lateProc = new EventEmitter();
        lateProc.exitCode = null;
        lateProc.signalCode = null;
        lateProc.stderr = new PassThrough();
        const stderrBox = { text: "" };
        const latePromise = provider.server.waitForHealth(5000, {
          proc: lateProc,
          stderr: stderrBox,
          command: "opencode",
          port: 4802,
        });
        setTimeout(() => {
          lateProc.emit("exit", 1, null);
          setTimeout(() => {
            stderrBox.text += "ServeError:\n";
            lateProc.stderr.end();
          }, 30);
        }, 10);
        await assert.rejects(latePromise, (error) => {
          assert.strictEqual(
            error.message,
            "The OpenCode server exited during start (code 1): ServeError:. Details in Output → OpenCode Chat. Port 4802 may already be in use (opencodeChat.server.port)."
          );
          return true;
        });

        const emptyProc = new EventEmitter();
        emptyProc.exitCode = null;
        emptyProc.signalCode = null;
        emptyProc.stderr = new PassThrough();
        const emptyPromise = provider.server.waitForHealth(5000, {
          proc: emptyProc,
          stderr: { text: "" },
          command: "opencode",
          port: 0,
        });
        setTimeout(() => {
          emptyProc.emit("exit", null, "SIGTERM");
          emptyProc.stderr.end();
        }, 10);
        await assert.rejects(emptyPromise, (error) => {
          assert.strictEqual(
            error.message,
            "The OpenCode server exited during start (signal SIGTERM). Details in Output → OpenCode Chat."
          );
          return true;
        });
      } finally {
        provider.server.url = savedHealthUrl;
        if (savedSettingsUrl === undefined) delete settings["server.url"];
        else settings["server.url"] = savedSettingsUrl;
        for (const socket of silentSockets) socket.destroy();
        await new Promise((resolve) => silentServer.close(resolve));
      }
    }

    // Stop during start before the spawn (while freePort is pending) never
    // spawns a process.
    await stopCurrent();
    resetForLocalStart();
    settings["server.command"] = localA.scriptPath;
    provider.server.stop();
    const freePortStartsBefore = localA.starts().length;
    const pendingFreePortStart = provider.server.ensure();
    provider.server.stop();
    await assert.rejects(() => pendingFreePortStart, /annullato/);
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.strictEqual(
      localA.starts().length,
      freePortStartsBefore,
      "stop before freePort resolves prevents a spawn"
    );
    assert.strictEqual(provider.server.proc, null);

    // Srv off during start abandons it silently; ↻ starts a fresh process.
    await stopCurrent();
    resetForLocalStart();
    settings["server.command"] = localDelay.scriptPath;
    posted.length = 0;
    const doomedReady = provider.onMessage({ type: "ready" });
    await waitFor(() => Boolean(provider.server.proc), 4000, "delayed process spawn");
    const doomedProc = provider.server.proc;
    const savedWarningStop = warningAnswer;
    warningAnswer = (rest) =>
      rest.includes("Stop chat server") ? "Stop chat server" : undefined;
    await provider.stopServer();
    warningAnswer = savedWarningStop;
    await doomedReady;
    await waitFor(
      () => doomedProc.exitCode !== null || doomedProc.signalCode !== null,
      4000,
      "stopped process exits"
    );
    assert.ok(
      !posted.some((item) => item.type === "status" && item.state === "error"),
      "stop during start posts no error status"
    );
    const stoppedStatus = posted
      .filter((item) => item.type === "status" && item.state === "stopped")
      .pop();
    assert.ok(stoppedStatus, "stop during start keeps stopped status");
    assert.strictEqual(stoppedStatus.detail, "server stopped");
    assert.strictEqual(provider.server.proc, null);
    assert.strictEqual(provider.server.url, "");
    const delayStartsBeforeRetry = localDelay.starts().length;
    posted.length = 0;
    await provider.onMessage({ type: "retry" });
    assert.ok(
      localDelay.starts().length > delayStartsBeforeRetry,
      "↻ after stop during start spawns a new process immediately"
    );
    assert.ok(provider.events && provider.events.running, "stream open after ↻");
    assert.ok(
      posted.some((item) => item.type === "status" && item.state === "connected"),
      "connected after ↻ following stop during start"
    );
    assert.ok(
      !posted.some((item) => item.type === "status" && item.state === "error"),
      "no error from the abandoned start after ↻"
    );

    // Restart during start terminates the first process and starts a second.
    await stopCurrent();
    resetForLocalStart();
    settings["server.command"] = localDelay.scriptPath;
    posted.length = 0;
    const restartStartsBefore = localDelay.starts().length;
    const firstReady = provider.ensureReady();
    await waitFor(() => Boolean(provider.server.proc), 4000, "first process for restart");
    await waitFor(
      () => localDelay.starts().length > restartStartsBefore,
      4000,
      "first process for restart logs start"
    );
    const firstRestartProc = provider.server.proc;
    await provider.restart();
    await firstReady;
    await waitFor(
      () => firstRestartProc.exitCode !== null || firstRestartProc.signalCode !== null,
      4000,
      "first process terminated by restart during start"
    );
    assert.ok(
      provider.server.proc && provider.server.proc !== firstRestartProc,
      "restart during start runs a second process"
    );
    assert.ok(
      localDelay.starts().length >= restartStartsBefore + 2,
      "restart during start spawned both processes"
    );
    assert.ok(provider.events && provider.events.running, "stream open after restart");
    assert.ok(
      posted.some((item) => item.type === "status" && item.state === "connected"),
      "connected after restart during start"
    );
    assert.ok(
      !posted.some((item) => item.type === "status" && item.state === "error"),
      "no error from the abandoned start on restart"
    );

    // A late exit from an abandoned attempt must not clear the new process.
    await stopCurrent();
    resetForLocalStart();
    settings["server.command"] = slowExit;
    provider.server.stop();
    const slowStart = provider.server.ensure();
    await waitFor(() => Boolean(provider.server.proc), 4000, "slow-exit process spawn");
    const lateExitProc = provider.server.proc;
    provider.server.stop();
    await assert.rejects(() => slowStart, /annullato/);
    settings["server.command"] = localA.scriptPath;
    await provider.server.ensure();
    const newProc = provider.server.proc;
    const newUrl = provider.server.url;
    const newPassword = provider.server.password;
    await waitFor(
      () => lateExitProc.exitCode !== null || lateExitProc.signalCode !== null,
      4000,
      "abandoned process late exit"
    );
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.strictEqual(provider.server.proc, newProc, "late exit keeps new proc");
    assert.strictEqual(provider.server.url, newUrl, "late exit keeps new url");
    assert.strictEqual(provider.server.password, newPassword, "late exit keeps new password");

    // An old ensureReady finally must not clear a newer ready promise.
    await stopCurrent();
    {
      const originalEnsureReadyInternal = provider.ensureReadyInternal;
      provider.ready = null;
      provider.readyView = null;
      try {
        let resolveOldInternal = null;
        let resolveNewInternal = null;
        provider.ensureReadyInternal = () =>
          new Promise((resolve) => {
            resolveOldInternal = resolve;
          });
        const oldReady = provider.ensureReady();
        assert.strictEqual(provider.ready, oldReady);
        provider.ready = null;
        provider.readyView = null;
        provider.ensureReadyInternal = () =>
          new Promise((resolve) => {
            resolveNewInternal = resolve;
          });
        const newReady = provider.ensureReady();
        assert.strictEqual(provider.ready, newReady);
        resolveOldInternal(null);
        await oldReady;
        assert.strictEqual(
          provider.ready,
          newReady,
          "old ensureReady finally does not clear the new promise"
        );
        await waitFor(() => Boolean(resolveNewInternal), 1000, "new ensureReady starts");
        resolveNewInternal(null);
        await newReady;
        assert.strictEqual(provider.ready, null, "new promise clears itself");
      } finally {
        provider.ensureReadyInternal = originalEnsureReadyInternal;
        provider.ready = null;
        provider.readyView = null;
      }
    }

    // A send waiting on an abandoned start gets sendFailed with no error line.
    await stopCurrent();
    resetForLocalStart();
    settings["server.command"] = localDelay.scriptPath;
    provider.sessionID = "ses_abandon";
    state["opencodeChat.sessionID"] = "ses_abandon";
    posted.length = 0;
    promptBodies.length = 0;
    const sendDuringStart = provider.onMessage({
      type: "send",
      text: "waiting on abandoned start",
      delivery: "queue",
    });
    await waitFor(() => Boolean(provider.server.proc), 4000, "process for waiting send");
    const sendProc = provider.server.proc;
    const savedWarningSend = warningAnswer;
    warningAnswer = (rest) =>
      rest.includes("Stop chat server") ? "Stop chat server" : undefined;
    await provider.stopServer();
    warningAnswer = savedWarningSend;
    await sendDuringStart;
    await waitFor(
      () => sendProc.exitCode !== null || sendProc.signalCode !== null,
      4000,
      "process of waiting send exits"
    );
    const abandonedSendFail = posted.find((item) => item.type === "sendFailed");
    assert.ok(abandonedSendFail, "send waiting on abandoned start posts sendFailed");
    assert.strictEqual(abandonedSendFail.text, "waiting on abandoned start");
    assert.ok(
      !posted.some((item) => item.type === "userMessage"),
      "no user bubble for send waiting on abandoned start"
    );
    assert.ok(
      !posted.some((item) => item.type === "error"),
      "no error line for send waiting on abandoned start"
    );
    assert.ok(
      !posted.some((item) => item.type === "status" && item.state === "error"),
      "no error status for send waiting on abandoned start"
    );

    // The same with the start already in flight (chat just opened): after Srv
    // off nothing starts a server again. Stop behaves like send.
    for (const waiting of ["send", "stop"]) {
      await stopCurrent();
      resetForLocalStart();
      settings["server.command"] = localDelay.scriptPath;
      provider.sessionID = "ses_abandon";
      state["opencodeChat.sessionID"] = "ses_abandon";
      posted.length = 0;
      const opening = provider.ensureReady().catch(() => {});
      await waitFor(() => Boolean(provider.server.proc), 4000, `${waiting}: process of the start`);
      const action = provider
        .onMessage({ type: waiting, text: "typed while opening", delivery: "queue" })
        .catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 50));
      warningAnswer = (rest) =>
        rest.includes("Stop chat server") ? "Stop chat server" : undefined;
      await provider.stopServer();
      warningAnswer = savedWarningSend;
      await Promise.all([opening, action]);
      await new Promise((resolve) => setTimeout(resolve, 900));
      const states = posted.filter((item) => item.type === "status").map((item) => item.state);
      assert.strictEqual(states.pop(), "stopped", `${waiting}: Srv off is not undone`);
      assert.ok(!provider.server.proc, `${waiting}: no server is left running`);
    }

    // Stderr longer than 300 chars keeps only the last 300 in the message.
    {
      const longProc = new EventEmitter();
      longProc.exitCode = null;
      longProc.signalCode = null;
      longProc.stderr = new PassThrough();
      const longText = "x".repeat(400) + "TAIL-300";
      const longPromise = provider.server.waitForHealth(5000, {
        proc: longProc,
        stderr: { text: longText },
        command: "opencode",
        port: 0,
      });
      setTimeout(() => {
        longProc.emit("exit", 2, null);
        longProc.stderr.end();
      }, 10);
      await assert.rejects(longPromise, (error) => {
        assert.ok(error.message.includes(longText.slice(-300)), "keeps last 300 stderr chars");
        assert.ok(!error.message.includes(longText.slice(-301)), "drops stderr before the last 300");
        return true;
      });
    }

    // Empty stderr with a fixed port still adds the port hint, no colon.
    {
      const emptyPortProc = new EventEmitter();
      emptyPortProc.exitCode = null;
      emptyPortProc.signalCode = null;
      emptyPortProc.stderr = new PassThrough();
      const emptyPortPromise = provider.server.waitForHealth(5000, {
        proc: emptyPortProc,
        stderr: { text: "   \n" },
        command: "opencode",
        port: 4802,
      });
      setTimeout(() => {
        emptyPortProc.emit("exit", 1, null);
        emptyPortProc.stderr.end();
      }, 10);
      await assert.rejects(emptyPortPromise, (error) => {
        assert.strictEqual(
          error.message,
          "The OpenCode server exited during start (code 1). Details in Output → OpenCode Chat. Port 4802 may already be in use (opencodeChat.server.port)."
        );
        return true;
      });
    }

    // A configured server.url left unanswered rejects at its 8 s deadline
    // even without stop().
    {
      const deadlineSockets = [];
      const deadlineServer = net.createServer((socket) => {
        deadlineSockets.push(socket);
        socket.on("error", () => {});
      });
      await new Promise((resolve) => deadlineServer.listen(0, "127.0.0.1", resolve));
      const deadlineUrl = `http://127.0.0.1:${deadlineServer.address().port}`;
      const savedDeadlineUrl = settings["server.url"];
      try {
        settings["server.url"] = deadlineUrl;
        delete settings["server.password"];
        provider.server.stop();
        const deadlineAt = Date.now();
        await assert.rejects(
          () => provider.server.ensure(),
          (error) => {
            assert.match(
              error.message,
              /^OpenCode non risponde \(.*\)\. Controlla il comando opencodeChat\.server\.command\.$/
            );
            return true;
          }
        );
        const waited = Date.now() - deadlineAt;
        assert.ok(
          waited >= 7500 && waited < 11000,
          `configured-url wait rejects near the 8 s deadline (waited ${waited} ms)`
        );
      } finally {
        provider.server.stop();
        if (savedDeadlineUrl === undefined) delete settings["server.url"];
        else settings["server.url"] = savedDeadlineUrl;
        for (const socket of deadlineSockets) socket.destroy();
        await new Promise((resolve) => deadlineServer.close(resolve));
      }
    }

    // A light-path ensureReady server.ensure abandoned by Srv off posts no
    // error status and still returns the send text via sendFailed.
    await stopCurrent();
    resetForLocalStart();
    provider.serverStopped = false;
    provider.sessionID = "ses_light_abandon";
    state["opencodeChat.sessionID"] = "ses_light_abandon";
    provider.synced = {
      generation: provider.server.generation,
      sessionID: provider.sessionID,
      epoch: provider.lifecycleEpoch,
      view: provider.viewEpoch,
    };
    provider.events = { open: true, stop() {} };
    {
      const originalLightEnsure = provider.server.ensure;
      let rejectLightEnsure = null;
      provider.server.ensure = () =>
        new Promise((_, reject) => {
          rejectLightEnsure = reject;
        });
      posted.length = 0;
      promptBodies.length = 0;
      const lightSend = provider.onMessage({
        type: "send",
        text: "light path abandoned",
        delivery: "queue",
      });
      await waitFor(() => Boolean(rejectLightEnsure), 2000, "light path ensure pending");
      const savedWarningLight = warningAnswer;
      warningAnswer = (rest) =>
        rest.includes("Stop chat server") ? "Stop chat server" : undefined;
      await provider.stopServer();
      warningAnswer = savedWarningLight;
      provider.server.ensure = originalLightEnsure;
      rejectLightEnsure(new Error("server stopped"));
      await lightSend;
      assert.ok(
        !posted.some((item) => item.type === "status" && item.state === "error"),
        "abandoned light path posts no error status"
      );
      const lightFailed = posted.find((item) => item.type === "sendFailed");
      assert.ok(lightFailed, "abandoned light path send posts sendFailed");
      assert.strictEqual(lightFailed.text, "light path abandoned");
      assert.ok(
        !posted.some((item) => item.type === "error"),
        "abandoned light path posts no error line"
      );
    }

    // A server that became ready and then exits keeps the terminate status.
    await stopCurrent();
    resetForLocalStart();
    settings["server.command"] = localA.scriptPath;
    posted.length = 0;
    await provider.onMessage({ type: "ready" });
    const readyExitProc = provider.server.proc;
    assert.ok(readyExitProc, "ready process exists");
    process.kill(-readyExitProc.pid, "SIGTERM");
    await waitFor(
      () => readyExitProc.exitCode !== null || readyExitProc.signalCode !== null,
      4000,
      "ready process exits"
    );
    await waitFor(
      () =>
        posted.some(
          (item) =>
            item.type === "status" &&
            item.state === "error" &&
            item.detail === "Server OpenCode terminato."
        ),
      2000,
      "ready exit terminate status"
    );
    assert.ok(
      posted.some(
        (item) =>
          item.type === "status" &&
          item.state === "error" &&
          item.detail === "Server OpenCode terminato."
      ),
      "ready server exiting later posts Server OpenCode terminato."
    );
  } finally {
    if (recoverTimer) clearTimeout(recoverTimer);
    provider.post = savedState2.post;
    provider.view = savedState2.view;
    warningAnswer = savedState2.warningAnswer;
    await stopCurrent();
    provider.server.url = savedState2.serverUrl;
    provider.server.password = savedState2.serverPassword;
    provider.server.version = savedState2.serverVersion;
    provider.server.generation = savedState2.serverGeneration;
    provider.mcpGeneration = savedState2.mcpGeneration;
    provider.sessionID = savedState2.sessionID;
    provider.running = savedState2.running;
    provider.serverStopped = savedState2.serverStopped;
    provider.forcedNative = savedState2.forcedNative;
    provider.lifecycleEpoch = savedState2.lifecycleEpoch;
    provider.webUrl = savedState2.webUrl;
    provider.webSentUrl = savedState2.webSentUrl;
    provider.reconcileText = savedState2.reconcileText;
    provider.ready = null;
    for (const key of Object.keys(settings)) delete settings[key];
    Object.assign(settings, savedSettings2);
    eventFailures = [];
    eventConnects = 0;
    sessionGetStatus = 200;
    sessionLocation = null;
    sessionTime = null;
    historyRows = [];
    historyEventConnects = [];
    historyDelayMs = 0;
    infoDown = false;
    onEventConnect = null;
    for (const response of eventResponses) {
      if (!response.writableEnded) response.end();
    }
    eventResponses = [];
  }

  // 13. Switching from the native view to the web UI detaches the hidden
  //     event stream (so a server crash does not respawn it), and a command
  //     change with a fixed port waits for the old process to exit.
  const savedSettings3 = { ...settings };
  const savedState3 = {
    view: provider.view,
    warningAnswer,
    sessionID: provider.sessionID,
    running: provider.running,
    serverStopped: provider.serverStopped,
    forcedNative: provider.forcedNative,
    lifecycleEpoch: provider.lifecycleEpoch,
    webUrl: provider.webUrl,
    webSentUrl: provider.webSentUrl,
    serverUrl: provider.server.url,
    serverPassword: provider.server.password,
    serverVersion: provider.server.version,
    serverGeneration: provider.server.generation,
    mcpGeneration: provider.mcpGeneration,
    reconcileText: provider.reconcileText,
  };
  const localNativeUi = writeLocalServer("localserve-native-ui");
  const localWeb26 = writeLocalServer("localserve-web26", { version: "2.6.0" });
  const fixedPort = await findFreePort();
  const localSlowExit = writeLocalServer("localserve-slow-exit", {
    exitDelayMs: 500,
  });
  const localFixedNew = writeLocalServer("localserve-fixed-new");
  const localSlowHealth = writeLocalServer("localserve-slow-health", {
    healthDelayMs: 1000,
  });
  const localSlowHealth26 = writeLocalServer("localserve-slow-health26", {
    version: "2.6.0",
    healthDelayMs: 1000,
  });
  try {
    // 13a. Native -> web through opencodeChat.ui: the native stream is
    //      detached, so crashing the server neither respawns it nor posts
    //      "connected".
    await stopCurrent();
    delete settings["server.url"];
    delete settings["server.password"];
    delete settings["server.port"];
    settings.ui = "native";
    settings["server.command"] = localNativeUi.scriptPath;
    settings["server.autoStart"] = true;
    provider.forcedNative = true;
    provider.serverStopped = false;
    provider.sessionID = "";
    state["opencodeChat.sessionID"] = "";
    provider.running = false;
    provider.reconcileText = null;
    provider.view = null;
    await provider.ensureReady();
    assert.strictEqual(localNativeUi.starts().length, 1);
    const nativeStream = provider.events;
    assert.ok(nativeStream && nativeStream.running, "native stream running");
    const uiProc = provider.server.proc;
    settings.ui = "web";
    fireConfig("opencodeChat.ui");
    assert.strictEqual(provider.mode(), "web", "opencodeChat.ui switches to web");
    assert.strictEqual(provider.events, null, "ui switch detaches the stream");
    assert.strictEqual(nativeStream.running, false, "ui switch stops the old stream");
    assert.strictEqual(provider.server.proc, uiProc, "ui switch keeps the server");
    posted.length = 0;
    process.kill(uiProc.pid, "SIGTERM");
    await waitFor(
      () => uiProc.exitCode !== null || uiProc.signalCode !== null,
      4000,
      "server crash after ui switch"
    );
    await new Promise((resolve) => setTimeout(resolve, 3500));
    assert.strictEqual(
      localNativeUi.starts().length,
      1,
      "ui switch: crashing the hidden server does not respawn it"
    );
    assert.strictEqual(provider.events, null, "ui switch: no stream reattached");
    assert.ok(
      !posted.some((item) => item.type === "status" && item.state === "connected"),
      "ui switch: no connected status after the crash"
    );

    // 13b. Native -> web through webOnNewServers after the 2.6 fallback's
    //      "Try web UI anyway" button: same detach on crash.
    await stopCurrent();
    delete settings["server.url"];
    delete settings["server.password"];
    delete settings["server.port"];
    settings.ui = "web";
    settings.webOnNewServers = false;
    settings["server.command"] = localWeb26.scriptPath;
    settings["server.autoStart"] = true;
    provider.forcedNative = false;
    provider.serverStopped = false;
    provider.sessionID = "";
    state["opencodeChat.sessionID"] = "";
    provider.running = false;
    provider.reconcileText = null;
    provider.view = null;
    warningAnswer = (rest) =>
      rest.includes("Try web UI anyway") ? "Try web UI anyway" : undefined;
    await provider.ensureWeb(false).catch(() => {});
    assert.strictEqual(provider.mode(), "native", "2.6 fallback uses native");
    assert.strictEqual(
      settings.webOnNewServers,
      true,
      "Try web UI anyway enables webOnNewServers"
    );
    await provider.ensureReady();
    const fallbackStream = provider.events;
    assert.ok(fallbackStream && fallbackStream.running, "fallback native stream running");
    const web26Proc = provider.server.proc;
    fireConfig("opencodeChat.webOnNewServers");
    assert.strictEqual(provider.mode(), "web", "webOnNewServers switches back to web");
    assert.strictEqual(provider.events, null, "webOnNewServers detaches the stream");
    assert.strictEqual(fallbackStream.running, false, "webOnNewServers stops the old stream");
    assert.strictEqual(provider.server.proc, web26Proc, "webOnNewServers keeps the server");
    posted.length = 0;
    process.kill(web26Proc.pid, "SIGTERM");
    await waitFor(
      () => web26Proc.exitCode !== null || web26Proc.signalCode !== null,
      4000,
      "server crash after webOnNewServers switch"
    );
    await new Promise((resolve) => setTimeout(resolve, 3500));
    assert.strictEqual(
      localWeb26.starts().length,
      1,
      "webOnNewServers: crashing the hidden server does not respawn it"
    );
    assert.strictEqual(provider.events, null, "webOnNewServers: no stream reattached");
    assert.ok(
      !posted.some((item) => item.type === "status" && item.state === "connected"),
      "webOnNewServers: no connected status after the crash"
    );

    // 13c. Changing server.command with a fixed port waits for the old
    //      process (500 ms to exit) before spawning the new one, and the new
    //      command binds the same port.
    await stopCurrent();
    delete settings["server.url"];
    delete settings["server.password"];
    settings.ui = "native";
    settings["server.port"] = fixedPort;
    settings["server.command"] = localSlowExit.scriptPath;
    settings["server.autoStart"] = true;
    settings.webOnNewServers = false;
    provider.forcedNative = true;
    provider.serverStopped = false;
    provider.sessionID = "";
    state["opencodeChat.sessionID"] = "";
    provider.running = false;
    provider.reconcileText = null;
    provider.view = null;
    warningAnswer = null;
    await provider.ensureReady();
    assert.strictEqual(localSlowExit.starts().length, 1);
    const slowProc = provider.server.proc;
    assert.ok(
      provider.server.url.endsWith(":" + fixedPort),
      "old server bound to the fixed port"
    );
    assert.ok(provider.events && provider.events.running);
    let slowExitAt = 0;
    const slowExit = new Promise((resolve) => {
      slowProc.once("exit", () => {
        slowExitAt = Date.now();
        resolve();
      });
    });
    const changeAt = Date.now();
    settings["server.command"] = localFixedNew.scriptPath;
    fireConfig("opencodeChat.server.command");
    assert.strictEqual(provider.events, null, "command change stops the stream");
    const readyPromise = provider.onMessage({ type: "ready" });
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.strictEqual(
      localFixedNew.starts().length,
      0,
      "new command waits while the old process is still exiting"
    );
    await slowExit;
    await readyPromise;
    assert.strictEqual(localFixedNew.starts().length, 1, "new command started");
    const newStartedAt = localFixedNew.times()[0];
    assert.ok(
      newStartedAt >= slowExitAt,
      "new command spawned only after the old process exited"
    );
    assert.ok(
      newStartedAt - changeAt < 3000,
      "wait for the old process is capped under 3 s"
    );
    assert.ok(
      provider.server.url.endsWith(":" + fixedPort),
      "new server bound to the same fixed port"
    );
    assert.ok(provider.events && provider.events.running, "new command stream running");

    // 13c-bis. Fixed port: stopping during the wait for the old slow-exiting
    //          process never spawns for the abandoned start, and the next
    //          start still waits for the old process before spawning.
    await stopCurrent();
    delete settings["server.url"];
    delete settings["server.password"];
    settings["server.port"] = fixedPort;
    settings["server.command"] = localSlowExit.scriptPath;
    settings["server.autoStart"] = true;
    provider.server.stop();
    await provider.server.ensure();
    const slowAgainProc = provider.server.proc;
    assert.ok(slowAgainProc, "slow server started on the fixed port");
    provider.server.stop();
    settings["server.command"] = localFixedNew.scriptPath;
    const fixedStartsBefore = localFixedNew.starts().length;
    const abandonedFixed = provider.server.ensure();
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.strictEqual(
      localFixedNew.starts().length,
      fixedStartsBefore,
      "fixed-port start waits while the old process is still exiting"
    );
    provider.server.stop();
    await assert.rejects(() => abandonedFixed, /annullato/);
    const retryFixed = provider.server.ensure();
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.strictEqual(
      localFixedNew.starts().length,
      fixedStartsBefore,
      "retry fixed-port start still waits for the old process"
    );
    await waitFor(
      () => slowAgainProc.exitCode !== null || slowAgainProc.signalCode !== null,
      4000,
      "old fixed-port process exits"
    );
    await retryFixed;
    assert.strictEqual(
      localFixedNew.starts().length,
      fixedStartsBefore + 1,
      "next fixed-port start spawns once the old process exited"
    );
    assert.ok(
      provider.server.url.endsWith(":" + fixedPort),
      "retry fixed-port start binds the fixed port"
    );

    // 13d. opencodeChat.ui switched to web while ensureReady is still waiting
    //      for a slow health check must abandon that start: no hidden stream
    //      may appear, and a crash must not respawn the server.
    await stopCurrent();
    delete settings["server.url"];
    delete settings["server.password"];
    delete settings["server.port"];
    delete settings.webOnNewServers;
    settings.ui = "native";
    settings["server.command"] = localSlowHealth.scriptPath;
    settings["server.autoStart"] = true;
    provider.forcedNative = true;
    provider.serverStopped = false;
    provider.sessionID = "";
    state["opencodeChat.sessionID"] = "";
    provider.running = false;
    provider.reconcileText = null;
    provider.view = null;
    warningAnswer = null;
    posted.length = 0;
    const pendingUiReady = provider.ensureReady().catch(() => {});
    await waitFor(
      () => Boolean(provider.server.proc) && Boolean(provider.server.url),
      2000,
      "pending ui start spawned"
    );
    const uiRaceProc = provider.server.proc;
    assert.strictEqual(provider.events, null, "no stream before the health wait ends");
    settings.ui = "web";
    fireConfig("opencodeChat.ui");
    assert.strictEqual(provider.mode(), "web", "ui switches to web while starting");
    await pendingUiReady;
    assert.strictEqual(
      provider.events,
      null,
      "in-flight native start is abandoned when switching to web"
    );
    assert.ok(
      !posted.some((item) => item.type === "status" && item.state === "connected"),
      "abandoned ui start does not post connected"
    );
    posted.length = 0;
    process.kill(uiRaceProc.pid, "SIGTERM");
    await waitFor(
      () => uiRaceProc.exitCode !== null || uiRaceProc.signalCode !== null,
      4000,
      "race server crash after ui switch"
    );
    await new Promise((resolve) => setTimeout(resolve, 4800));
    assert.strictEqual(
      localSlowHealth.starts().length,
      1,
      "ui race: crashing the server does not respawn it"
    );
    assert.strictEqual(provider.events, null, "ui race: no hidden stream after crash");
    assert.ok(
      !posted.some((item) => item.type === "status" && item.state === "connected"),
      "ui race: no connected status after crash"
    );

    // 13e. Same race through the 2.6 fallback's "Try web UI anyway" button
    //      (webOnNewServers) while a post-fallback ensureReady is pending.
    await stopCurrent();
    delete settings["server.url"];
    delete settings["server.password"];
    delete settings["server.port"];
    settings.ui = "web";
    settings.webOnNewServers = false;
    settings["server.command"] = localSlowHealth26.scriptPath;
    settings["server.autoStart"] = true;
    provider.forcedNative = false;
    provider.serverStopped = false;
    provider.sessionID = "";
    state["opencodeChat.sessionID"] = "";
    provider.running = false;
    provider.reconcileText = null;
    provider.view = null;
    let answerWarning = null;
    warningAnswer = (rest) => {
      if (!rest.includes("Try web UI anyway")) return undefined;
      return new Promise((resolve) => {
        answerWarning = () => resolve("Try web UI anyway");
      });
    };
    const fallbackWeb = provider.ensureWeb(false).catch(() => {});
    await waitFor(
      () => typeof answerWarning === "function",
      5000,
      "2.6 fallback warning shown"
    );
    assert.strictEqual(provider.mode(), "native", "fallback warning uses native");
    const pendingFallbackReady = provider.ensureReady().catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.strictEqual(provider.events, null, "no stream while health probe is pending");
    answerWarning();
    await fallbackWeb;
    assert.strictEqual(
      settings.webOnNewServers,
      true,
      "Try web UI anyway enables webOnNewServers"
    );
    posted.length = 0;
    fireConfig("opencodeChat.webOnNewServers");
    assert.strictEqual(provider.mode(), "web", "webOnNewServers switches to web");
    await pendingFallbackReady;
    assert.strictEqual(
      provider.events,
      null,
      "in-flight native start is abandoned when webOnNewServers switches to web"
    );
    assert.ok(
      !posted.some((item) => item.type === "status" && item.state === "connected"),
      "abandoned fallback start does not post connected"
    );
    const fallbackRaceProc = provider.server.proc;
    posted.length = 0;
    process.kill(fallbackRaceProc.pid, "SIGTERM");
    await waitFor(
      () =>
        fallbackRaceProc.exitCode !== null || fallbackRaceProc.signalCode !== null,
      4000,
      "race server crash after webOnNewServers switch"
    );
    await new Promise((resolve) => setTimeout(resolve, 4800));
    assert.strictEqual(
      localSlowHealth26.starts().length,
      1,
      "webOnNewServers race: crashing the server does not respawn it"
    );
    assert.strictEqual(provider.events, null, "webOnNewServers race: no hidden stream");
    assert.ok(
      !posted.some((item) => item.type === "status" && item.state === "connected"),
      "webOnNewServers race: no connected status after crash"
    );
  } finally {
    warningAnswer = savedState3.warningAnswer;
    await stopCurrent();
    provider.view = savedState3.view;
    provider.server.url = savedState3.serverUrl;
    provider.server.password = savedState3.serverPassword;
    provider.server.version = savedState3.serverVersion;
    provider.server.generation = savedState3.serverGeneration;
    provider.mcpGeneration = savedState3.mcpGeneration;
    provider.sessionID = savedState3.sessionID;
    provider.running = savedState3.running;
    provider.serverStopped = savedState3.serverStopped;
    provider.forcedNative = savedState3.forcedNative;
    provider.lifecycleEpoch = savedState3.lifecycleEpoch;
    provider.webUrl = savedState3.webUrl;
    provider.webSentUrl = savedState3.webSentUrl;
    provider.reconcileText = savedState3.reconcileText;
    provider.ready = null;
    for (const key of Object.keys(settings)) delete settings[key];
    Object.assign(settings, savedSettings3);
    for (const response of eventResponses) {
      if (!response.writableEnded) response.end();
    }
    eventResponses = [];
  }


  // 13. Native chat keeps tool cards, tokens and errors across send/stop/
  //     permission replies, reloads them from history, and renders queued
  //     deliveries exactly once.
  const savedSettings3K = { ...settings };
  const savedWarning3K = warningAnswer;
  const savedState3K = {
    view: provider.view,
    post: provider.post,
    ensureReady: provider.ensureReady,
    sessionID: provider.sessionID,
    running: provider.running,
    serverStopped: provider.serverStopped,
    forcedNative: provider.forcedNative,
    lifecycleEpoch: provider.lifecycleEpoch,
    webUrl: provider.webUrl,
    webSentUrl: provider.webSentUrl,
    serverUrl: provider.server.url,
    serverPassword: provider.server.password,
    serverVersion: provider.server.version,
    serverGeneration: provider.server.generation,
    mcpGeneration: provider.mcpGeneration,
    reconcileText: provider.reconcileText,
    synced: provider.synced,
    viewEpoch: provider.viewEpoch,
    queue: provider.queue,
  };
  try {
    await stopCurrent();
    eventResponses = [];
    eventFailures = [];
    eventConnects = 0;
    sessionGetStatus = 200;
    sessionLocation = null;
    sessionTime = null;
    infoDown = false;
    onEventConnect = null;
    historyDelayMs = 0;
    historyEventConnects = [];
    historyRows = [
      { id: "u_keep", type: "user", text: "first question" },
      {
        id: "a_keep",
        type: "assistant",
        content: [
          { type: "text", text: "let me look " },
          {
            type: "tool",
            id: "call_keep",
            name: "read",
            state: {
              status: "completed",
              input: { path: "a.txt" },
              content: [{ type: "text", text: "Read file a.txt" }],
            },
          },
        ],
        tokens: { input: 0, output: 0 },
        cost: 0,
      },
    ];
    promptResponseID = "";
    interruptCalls = 0;
    permissionReplies = [];
    settings.ui = "native";
    settings["server.url"] = url;
    settings["server.command"] = fakeOpencode;
    settings["server.autoStart"] = true;
    delete settings["server.password"];
    provider.forcedNative = true;
    provider.serverStopped = false;
    provider.sessionID = "ses_keep";
    state["opencodeChat.sessionID"] = "ses_keep";
    provider.running = false;
    provider.reconcileText = null;
    provider.ready = null;
    provider.synced = null;

    const baseEnsureReady = provider.ensureReady;
    let ensureReadyCalls = 0;
    provider.ensureReady = function (...args) {
      ensureReadyCalls += 1;
      return baseEnsureReady.apply(this, args);
    };
    const establish = async () => {
      historyEventConnects = [];
      provider.synced = null;
      await provider.ensureReady();
      assert.ok(provider.synced, "full load marks the session synced");
      assert.ok(
        provider.events && provider.events.running && provider.events.open,
        "event stream is open after full load"
      );
      assert.ok(historyEventConnects.length > 0, "full load fetches history");
    };

    // 13a. Light path once connected: second send, stop, permission reply and
    //      reveal do not reload history or call the full sequence.
    await establish();
    ensureReadyCalls = 0;
    historyEventConnects = [];
    posted.length = 0;
    promptBodies.length = 0;
    await provider.onMessage({ type: "send", text: "second message", delivery: "queue" });
    assert.ok(promptBodies.some((body) => body.text === "second message"));
    assert.strictEqual(ensureReadyCalls, 0, "connected send uses the light path");
    assert.strictEqual(historyEventConnects.length, 0, "connected send does not reload history");
    assert.ok(!posted.some((item) => item.type === "history"), "no history message on send");

    ensureReadyCalls = 0;
    historyEventConnects = [];
    interruptCalls = 0;
    posted.length = 0;
    await provider.onMessage({ type: "stop" });
    assert.strictEqual(interruptCalls, 1, "stop hits the interrupt endpoint");
    assert.strictEqual(ensureReadyCalls, 0, "connected stop uses the light path");
    assert.strictEqual(historyEventConnects.length, 0, "connected stop does not reload history");

    ensureReadyCalls = 0;
    historyEventConnects = [];
    permissionReplies = [];
    posted.length = 0;
    await provider.onMessage({
      type: "permissionReply",
      id: "perm_light",
      decision: "always",
    });
    assert.deepStrictEqual(permissionReplies, [{ decision: "always" }]);
    assert.strictEqual(ensureReadyCalls, 0, "connected permission reply uses the light path");
    assert.strictEqual(
      historyEventConnects.length,
      0,
      "connected permission reply does not reload history"
    );

    ensureReadyCalls = 0;
    historyEventConnects = [];
    opened.length = 0;
    await provider.reveal();
    assert.ok(
      opened.some((item) => String(item[0]).endsWith(".focus")),
      "reveal focuses the chat view"
    );
    assert.strictEqual(ensureReadyCalls, 0, "reveal uses the light path when connected");
    assert.strictEqual(historyEventConnects.length, 0, "reveal does not reload history");

    // 13b. Two quick sends on the real connected path get distinct ids.
    posted.length = 0;
    promptBodies.length = 0;
    historyEventConnects = [];
    const quickA = provider.onMessage({ type: "send", text: "AA", delivery: "queue" });
    const quickB = provider.onMessage({ type: "send", text: "BB", delivery: "queue" });
    await Promise.all([quickA, quickB]);
    const quickUsers = posted.filter((item) => item.type === "userMessage");
    assert.strictEqual(quickUsers.length, 2, "two quick sends show two user bubbles");
    assert.notStrictEqual(
      quickUsers[0].message.id,
      quickUsers[1].message.id,
      "quick send local ids are distinct"
    );
    for (const item of quickUsers) {
      assert.match(item.message.id, /^local-\d+-\d+$/);
    }
    assert.deepStrictEqual(
      quickUsers.map((item) => item.message.text).sort(),
      ["AA", "BB"]
    );
    assert.strictEqual(historyEventConnects.length, 0, "quick sends do not reload history");

    // 13c. Inbox events keep queue text, remove the item on delivery and post
    //      queueDelivered with the text read before removal; a successful
    //      prompt with an inbox id links the local bubble to it.
    promptResponseID = "inbox_link_1";
    posted.length = 0;
    promptBodies.length = 0;
    await provider.onMessage({ type: "send", text: "direct linked", delivery: "queue" });
    promptResponseID = "";
    const linkedUser = posted.find((item) => item.type === "userMessage");
    const linked = posted.find((item) => item.type === "userMessageLinked");
    assert.ok(linked, "prompt response inbox id posts a link");
    assert.strictEqual(linked.id, linkedUser.message.id);
    assert.strictEqual(linked.inboxID, "inbox_link_1");

    provider.queue = [];
    posted.length = 0;
    provider.onEvent({
      type: "session.inbox.enqueued",
      data: {
        sessionID: "ses_keep",
        inboxID: "inbox_q1",
        item: { payload: { text: "queued one" }, delivery: "queue" },
      },
    });
    assert.deepStrictEqual(provider.queue, [
      { id: "inbox_q1", text: "queued one", delivery: "queue" },
    ]);
    assert.ok(
      posted.some(
        (item) =>
          item.type === "queueAdd" &&
          item.item.id === "inbox_q1" &&
          item.item.text === "queued one"
      )
    );
    posted.length = 0;
    provider.onEvent({
      type: "session.inbox.delivered",
      data: { sessionID: "ses_keep", inboxID: "inbox_q1" },
    });
    assert.deepStrictEqual(provider.queue, [], "delivered item is removed from the queue");
    assert.ok(
      posted.some((item) => item.type === "queueRemove" && item.id === "inbox_q1")
    );
    const deliveredPost = posted.find((item) => item.type === "queueDelivered");
    assert.ok(deliveredPost, "delivery posts queueDelivered");
    assert.strictEqual(deliveredPost.id, "inbox_q1");
    assert.strictEqual(deliveredPost.text, "queued one");

    // 13d. loadHistory carries tool parts, tokens/cost and stored errors, and
    //      the real chat.js renders them with the existing cards and marks.
    const historyRowsWithTools = [
      {
        id: "a_hist",
        type: "assistant",
        content: [
          { type: "text", text: "answer " },
          {
            type: "tool",
            id: "t_ok",
            name: "read",
            state: {
              status: "completed",
              input: { path: "a.txt" },
              content: [{ type: "text", text: "Read file a.txt" }],
            },
          },
          {
            type: "tool",
            id: "t_bad",
            name: "write",
            state: {
              status: "error",
              input: { path: "b.txt" },
              error: { message: "denied" },
            },
          },
          {
            type: "tool",
            id: "t_run",
            name: "bash",
            state: { status: "running", input: { cmd: "ls" } },
          },
          {
            type: "tool",
            callID: "t_call",
            name: "grep",
            state: { status: "pending", input: {} },
          },
        ],
        tokens: { input: 12, output: 34 },
        cost: 0.5,
      },
      {
        id: "a_abort",
        type: "assistant",
        content: [{ type: "text", text: "stopped" }],
        error: { type: "aborted", message: "Step interrupted" },
      },
      {
        id: "a_err",
        type: "assistant",
        content: [{ type: "text", text: "oops" }],
        error: { type: "api", message: "boom" },
      },
      { id: "u_hist", type: "user", text: "question" },
    ];
    historyRows = historyRowsWithTools;
    posted.length = 0;
    await provider.loadHistory();
    const historyPost = posted.filter((item) => item.type === "history").pop();
    assert.ok(historyPost, "loadHistory posts history");
    const histMessages = historyPost.messages;
    assert.deepStrictEqual(
      histMessages.filter((item) => item.role === "system"),
      [{ id: "a_err-error", role: "system", text: "Error: boom" }],
      "stored non-aborted error is kept and aborted error is skipped"
    );
    assert.ok(
      !histMessages.some((item) => String(item.text || "").includes("Step interrupted")),
      "aborted error text is not shown"
    );
    const errIndex = histMessages.findIndex((item) => item.id === "a_err");
    assert.strictEqual(histMessages[errIndex + 1].role, "system");
    const assistantHist = histMessages.find((item) => item.id === "a_hist");
    assert.deepStrictEqual(assistantHist.tokens, { input: 12, output: 34 });
    assert.strictEqual(assistantHist.cost, 0.5);
    assert.deepStrictEqual(assistantHist.tools, [
      {
        id: "t_ok",
        name: "read",
        input: '{"path":"a.txt"}',
        ok: true,
        text: "Read file a.txt",
      },
      {
        id: "t_bad",
        name: "write",
        input: '{"path":"b.txt"}',
        ok: false,
        text: "denied",
      },
      {
        id: "t_run",
        name: "bash",
        input: '{"cmd":"ls"}',
        ok: null,
        text: "",
      },
      {
        id: "t_call",
        name: "grep",
        input: "{}",
        ok: null,
        text: "",
      },
    ]);

    const histChat = loadChat();
    histChat.receive(historyPost);
    assert.deepStrictEqual(
      histChat.messagesEl.children.map((node) =>
        node.dataset && node.dataset.id
          ? node.dataset.id
          : node.className + ":" + node.textContent
      ),
      ["u_hist", "a_err", "system:Error: boom", "a_abort", "a_hist"]
    );
    assert.deepStrictEqual(systemLines(histChat), ["Error: boom"]);
    const histRoot = histChat.messagesEl.children.find(
      (node) => node.dataset && node.dataset.id === "a_hist"
    );
    assert.ok(histRoot);
    assert.strictEqual(histRoot.children[1].textContent, "answer ");
    const toolEls = histRoot.children[2].children;
    assert.strictEqual(toolEls.length, 4);
    assert.strictEqual(toolEls[0].children[0].textContent, "✓ read");
    assert.strictEqual(toolEls[0].children[1].textContent, '{\n  "path": "a.txt"\n}');
    assert.strictEqual(toolEls[0].children[2].textContent, "Read file a.txt");
    assert.strictEqual(toolEls[1].children[0].textContent, "✗ write");
    assert.strictEqual(toolEls[1].children[2].textContent, "denied");
    assert.strictEqual(toolEls[1].open, true);
    assert.strictEqual(toolEls[2].children[0].textContent, "bash");
    assert.ok(!toolEls[2].open);
    assert.strictEqual(toolEls[2].children[2].textContent, "");
    assert.strictEqual(toolEls[3].children[0].textContent, "grep");
    assert.strictEqual(histRoot.children[3].textContent, "12 in · 34 out · $0.500000");

    // 13e. Full reload still runs on webview ready, restart, Srv off,
    //      generation change, lost event stream and session change.
    historyRows = [];
    await establish();
    historyEventConnects = [];
    let fullCallsBefore = ensureReadyCalls;
    await provider.onMessage({ type: "ready" });
    assert.ok(ensureReadyCalls > fullCallsBefore, "webview ready runs the full sequence");
    assert.ok(historyEventConnects.length > 0, "webview ready reloads history");

    await establish();
    historyEventConnects = [];
    await provider.onMessage({ type: "restartServer" });
    assert.ok(historyEventConnects.length > 0, "restart reloads history");

    await establish();
    warningAnswer = (rest) =>
      rest.includes("Stop chat server") ? "Stop chat server" : undefined;
    await provider.stopServer();
    warningAnswer = savedWarning3K;
    assert.strictEqual(provider.serverStopped, true);
    assert.strictEqual(provider.synced, null, "Srv off clears synced");
    historyEventConnects = [];
    promptBodies.length = 0;
    posted.length = 0;
    await provider.onMessage({ type: "send", text: "after srv off", delivery: "queue" });
    assert.ok(historyEventConnects.length > 0, "send after Srv off reloads history");
    assert.ok(promptBodies.some((body) => body.text === "after srv off"));

    await establish();
    historyEventConnects = [];
    fullCallsBefore = ensureReadyCalls;
    provider.server.generation += 1;
    posted.length = 0;
    promptBodies.length = 0;
    await provider.onMessage({ type: "send", text: "gen change", delivery: "queue" });
    assert.ok(ensureReadyCalls > fullCallsBefore, "generation change falls back to full load");
    assert.ok(historyEventConnects.length > 0, "generation change reloads history");

    await establish();
    historyEventConnects = [];
    fullCallsBefore = ensureReadyCalls;
    provider.events.stop();
    provider.events = null;
    posted.length = 0;
    promptBodies.length = 0;
    await provider.onMessage({ type: "send", text: "events null", delivery: "queue" });
    assert.ok(ensureReadyCalls > fullCallsBefore, "no event stream falls back to full load");
    assert.ok(historyEventConnects.length > 0, "missing event stream reloads history");

    await establish();
    historyEventConnects = [];
    fullCallsBefore = ensureReadyCalls;
    provider.sessionID = "ses_changed";
    state["opencodeChat.sessionID"] = "ses_changed";
    posted.length = 0;
    promptBodies.length = 0;
    await provider.onMessage({ type: "send", text: "session changed", delivery: "queue" });
    assert.ok(ensureReadyCalls > fullCallsBefore, "session change falls back to full load");
    assert.ok(historyEventConnects.length > 0, "session change reloads history");

    // 13f. Real chat.js: a queued delivery moves its bubble to the end before
    //      its reply, dedupes delivered-before-link and duplicate texts.
    const moveChat = loadChat();
    moveChat.receive({
      type: "history",
      messages: [
        { id: "u0", role: "user", text: "first" },
        { id: "a0", role: "assistant", text: "first reply" },
      ],
    });
    moveChat.receive({
      type: "queue",
      items: [{ id: "inbox_q1", text: "queued one", delivery: "queue" }],
    });
    moveChat.receive({
      type: "userMessage",
      message: { id: "local-q1", role: "user", text: "queued one" },
    });
    moveChat.receive({
      type: "userMessageLinked",
      id: "local-q1",
      inboxID: "inbox_q1",
    });
    moveChat.receive({ type: "assistantStart", id: "a_other" });
    moveChat.receive({ type: "delta", id: "a_other", text: "other run" });
    moveChat.receive({ type: "queueDelivered", id: "inbox_q1", text: "queued one" });
    assert.strictEqual(
      userBubbles(moveChat).filter((node) => node.children[1].textContent === "queued one").length,
      1,
      "delivered queued bubble is not duplicated"
    );
    assert.strictEqual(userBubbles(moveChat).length, 2);
    assert.strictEqual(userBubbles(moveChat)[1].dataset.id, "local-q1");
    assert.strictEqual(
      moveChat.messagesEl.children[moveChat.messagesEl.children.length - 1].dataset.id,
      "local-q1",
      "delivered queued bubble moves to the end"
    );
    assert.strictEqual(moveChat.elements.queue.hidden, true, "queue item is removed");
    moveChat.receive({ type: "assistantStart", id: "a_reply" });
    moveChat.receive({ type: "delta", id: "a_reply", text: "reply" });
    assert.deepStrictEqual(
      moveChat.messagesEl.children
        .filter((node) => node.dataset && node.dataset.id)
        .slice(-2)
        .map((node) => node.dataset.id),
      ["local-q1", "a_reply"],
      "queued bubble appears directly before its reply"
    );

    const linkChat = loadChat();
    linkChat.receive({
      type: "history",
      messages: [
        { id: "u0", role: "user", text: "first" },
        { id: "a0", role: "assistant", text: "first reply" },
      ],
    });
    linkChat.receive({
      type: "queueAdd",
      item: { id: "inbox_q2", text: "queued two", delivery: "queue" },
    });
    linkChat.receive({
      type: "userMessage",
      message: { id: "local-q2", role: "user", text: "queued two" },
    });
    linkChat.receive({ type: "assistantStart", id: "a_after" });
    linkChat.receive({ type: "delta", id: "a_after", text: "later" });
    linkChat.receive({ type: "queueDelivered", id: "inbox_q2", text: "" });
    assert.strictEqual(
      userBubbles(linkChat).filter((node) => node.children[1].textContent === "queued two").length,
      1,
      "delivered before POST link matches the pending local bubble"
    );
    assert.strictEqual(userBubbles(linkChat).length, 2);
    assert.strictEqual(userBubbles(linkChat)[1].dataset.id, "local-q2");
    assert.strictEqual(
      linkChat.messagesEl.children[linkChat.messagesEl.children.length - 1].dataset.id,
      "local-q2"
    );
    linkChat.receive({
      type: "userMessageLinked",
      id: "local-q2",
      inboxID: "inbox_q2",
    });
    assert.strictEqual(userBubbles(linkChat).length, 2, "late link does not add a bubble");
    assert.strictEqual(userBubbles(linkChat)[1].dataset.id, "local-q2");
    assert.ok(
      !linkChat.messagesEl.children.some(
        (node) => node.dataset && node.dataset.id === "inbox_q2"
      )
    );

    const dupChat = loadChat();
    dupChat.receive({
      type: "history",
      messages: [
        { id: "u0", role: "user", text: "q" },
        { id: "a0", role: "assistant", text: "a" },
      ],
    });
    dupChat.receive({
      type: "queue",
      items: [
        { id: "inbox_dup", text: "dup", delivery: "queue" },
        { id: "inbox_other", text: "dup", delivery: "queue" },
      ],
    });
    dupChat.receive({
      type: "userMessage",
      message: { id: "local-linked", role: "user", text: "dup" },
    });
    dupChat.receive({
      type: "userMessageLinked",
      id: "local-linked",
      inboxID: "inbox_other",
    });
    dupChat.receive({ type: "queueDelivered", id: "inbox_dup", text: "dup" });
    assert.deepStrictEqual(
      userBubbles(dupChat).map((node) => node.dataset.id),
      ["u0", "local-linked", "inbox_dup"],
      "linked duplicate text is not stolen; a new inbox bubble is added"
    );
    dupChat.receive({ type: "queueDelivered", id: "inbox_dup", text: "dup" });
    assert.deepStrictEqual(
      userBubbles(dupChat).map((node) => node.dataset.id),
      ["u0", "local-linked", "inbox_dup"],
      "repeated delivery of the same inbox id adds no duplicate"
    );
    dupChat.receive({
      type: "userMessageLinked",
      id: "local-late",
      inboxID: "inbox_dup",
    });
    assert.strictEqual(userBubbles(dupChat).length, 3);
    assert.ok(
      !userBubbles(dupChat).some((node) => node.dataset.id === "local-late"),
      "userMessageLinked after delivery only links"
    );

    // 13g. A webview ready arriving while an ensureReady is in flight must
    //      load history again for the new view and stamp synced with it.
    provider.sessionID = "ses_keep";
    state["opencodeChat.sessionID"] = "ses_keep";
    historyRows = [];
    historyEventConnects = [];
    posted.length = 0;
    await establish();
    const originalRefreshInboxForReady = provider.refreshInbox;
    let releaseInboxGate = null;
    const inboxGate = new Promise((resolve) => {
      releaseInboxGate = resolve;
    });
    let heldInbox = false;
    provider.refreshInbox = async function (...args) {
      if (!heldInbox) {
        heldInbox = true;
        await inboxGate;
      }
      return originalRefreshInboxForReady.apply(this, args);
    };
    posted.length = 0;
    historyEventConnects = [];
    const viewBeforeReady = provider.viewEpoch;
    const firstLoad = provider.ensureReady();
    await waitFor(
      () => posted.some((item) => item.type === "history"),
      4000,
      "history posted before ready"
    );
    const historyBeforeReady = posted.filter((item) => item.type === "history").length;
    const readyWhileLoading = provider.onMessage({ type: "ready" });
    await waitFor(() => provider.viewEpoch > viewBeforeReady, 2000, "ready bumps view");
    releaseInboxGate();
    await Promise.all([firstLoad, readyWhileLoading]);
    provider.refreshInbox = originalRefreshInboxForReady;
    assert.ok(
      posted.filter((item) => item.type === "history").length > historyBeforeReady,
      "history is posted again after ready for the new webview"
    );
    assert.ok(provider.synced, "post-ready load marks synced");
    assert.strictEqual(
      provider.synced.view,
      provider.viewEpoch,
      "synced is stamped with the post-ready view"
    );

    // 13h. A reconnect whose loadHistory fails leaves synced cleared, so the
    //      next send reloads history instead of trusting the old marker.
    historyRows = [];
    await establish();
    const originalLoadHistoryForFail = provider.loadHistory;
    let failHistoryOnce = true;
    provider.loadHistory = async function (...args) {
      if (failHistoryOnce) {
        failHistoryOnce = false;
        throw new Error("history boom");
      }
      return originalLoadHistoryForFail.apply(this, args);
    };
    await provider.onStreamReconnect();
    provider.loadHistory = originalLoadHistoryForFail;
    assert.strictEqual(provider.synced, null, "failed reconnect clears synced");
    historyEventConnects = [];
    posted.length = 0;
    promptBodies.length = 0;
    ensureReadyCalls = 0;
    await provider.onMessage({
      type: "send",
      text: "after failed reconnect",
      delivery: "queue",
    });
    assert.ok(ensureReadyCalls > 0, "send after failed reconnect runs full ensureReady");
    assert.ok(historyEventConnects.length > 0, "send after failed reconnect reloads history");
    assert.ok(promptBodies.some((body) => body.text === "after failed reconnect"));

    // 13i. A generation change during the light-path server.ensure() recheck
    //      falls back to the full sequence and reloads history.
    historyRows = [];
    await establish();
    historyEventConnects = [];
    posted.length = 0;
    promptBodies.length = 0;
    ensureReadyCalls = 0;
    const originalServerEnsureForGen = provider.server.ensure;
    let bumpedDuringEnsure = false;
    provider.server.ensure = async function (...args) {
      const result = await originalServerEnsureForGen.apply(this, args);
      if (!bumpedDuringEnsure) {
        bumpedDuringEnsure = true;
        this.generation += 1;
      }
      return result;
    };
    try {
      await provider.onMessage({
        type: "send",
        text: "generation during ensure",
        delivery: "queue",
      });
    } finally {
      provider.server.ensure = originalServerEnsureForGen;
    }
    assert.ok(bumpedDuringEnsure, "generation was bumped during server.ensure");
    assert.ok(
      ensureReadyCalls > 0,
      "generation change after server.ensure falls back to full ensureReady"
    );
    assert.ok(
      historyEventConnects.length > 0,
      "generation change after server.ensure reloads history"
    );

    // 13i-bis. A light-path server.ensure() failure posts the status error and
    //          still rejects the send.
    assert.ok(provider.synced);
    posted.length = 0;
    promptBodies.length = 0;
    const originalServerEnsureForLightFail = provider.server.ensure;
    provider.server.ensure = async function () {
      throw new Error("light ensure boom");
    };
    try {
      await provider.onMessage({
        type: "send",
        text: "light ensure fail",
        delivery: "queue",
      });
    } finally {
      provider.server.ensure = originalServerEnsureForLightFail;
    }
    assert.ok(
      posted.some(
        (item) => item.type === "sendFailed" && item.text === "light ensure fail"
      ),
      "light-path ensure failure still rejects the send"
    );
    assert.ok(
      posted.some(
        (item) =>
          item.type === "status" &&
          item.state === "error" &&
          /light ensure boom/.test(item.detail || "")
      ),
      "light-path ensure failure posts a status error"
    );
    assert.ok(
      !posted.some((item) => item.type === "userMessage"),
      "no user bubble on light-path ensure failure"
    );

    // 13j. End-to-end with real chat.js: a queued bubble delivered after
    //      another message was sent is moved before its reply, and an Error
    //      line from a failed run survives the next send.
    const e2eChat = loadChat();
    const savedPostImpl = provider.post;
    const e2ePending = [];
    provider.post = (type, payload = {}) => {
      posted.push({ type, ...payload });
      e2eChat.receive({ type, ...payload });
    };
    e2eChat.setOnPost((message) => {
      if (message.type === "ready") return undefined;
      const promise = provider.onMessage(message);
      e2ePending.push(promise);
      return promise;
    });
    try {
      historyRows = [];
      provider.synced = null;
      await provider.onMessage({ type: "ready" });
      await Promise.all(e2ePending.splice(0));
      assert.ok(provider.synced);

      e2eChat.input.value = "first";
      e2eChat.sendBtn.dispatch("click");
      await Promise.all(e2ePending.splice(0));
      provider.onEvent({
        type: "session.execution.started",
        data: { sessionID: "ses_keep" },
      });
      provider.onEvent({
        type: "session.text.started",
        data: { sessionID: "ses_keep", assistantMessageID: "a_first" },
      });
      provider.onEvent({
        type: "session.text.delta",
        data: { sessionID: "ses_keep", assistantMessageID: "a_first", delta: "first reply" },
      });
      provider.onEvent({
        type: "session.text.ended",
        data: { sessionID: "ses_keep", assistantMessageID: "a_first", text: "first reply" },
      });

      promptResponseID = "inbox_e2e";
      e2eChat.input.value = "queued e2e";
      e2eChat.sendBtn.dispatch("click");
      await Promise.all(e2ePending.splice(0));
      promptResponseID = "";
      provider.onEvent({
        type: "session.inbox.enqueued",
        data: {
          sessionID: "ses_keep",
          inboxID: "inbox_e2e",
          item: { payload: { text: "queued e2e" }, delivery: "queue" },
        },
      });
      const queuedLocal = posted
        .filter((item) => item.type === "userMessage" && item.message.text === "queued e2e")
        .pop().message.id;

      e2eChat.input.value = "another message";
      e2eChat.sendBtn.dispatch("click");
      await Promise.all(e2ePending.splice(0));

      provider.onEvent({
        type: "session.inbox.delivered",
        data: { sessionID: "ses_keep", inboxID: "inbox_e2e" },
      });
      provider.onEvent({
        type: "session.text.started",
        data: { sessionID: "ses_keep", assistantMessageID: "a_queued_reply" },
      });
      provider.onEvent({
        type: "session.text.delta",
        data: {
          sessionID: "ses_keep",
          assistantMessageID: "a_queued_reply",
          delta: "reply to queued",
        },
      });
      provider.onEvent({
        type: "session.text.ended",
        data: {
          sessionID: "ses_keep",
          assistantMessageID: "a_queued_reply",
          text: "reply to queued",
        },
      });
      const queuedMatches = userBubbles(e2eChat).filter(
        (node) => node.children[1].textContent === "queued e2e"
      );
      assert.strictEqual(queuedMatches.length, 1, "exactly one queued user bubble");
      assert.strictEqual(queuedMatches[0].dataset.id, queuedLocal);
      const e2eIds = e2eChat.messagesEl.children
        .filter((node) => node.dataset && node.dataset.id)
        .map((node) => node.dataset.id);
      assert.deepStrictEqual(
        e2eIds.slice(-2),
        [queuedLocal, "a_queued_reply"],
        "queued bubble appears directly before its reply"
      );

      provider.onEvent({
        type: "session.execution.failed",
        data: { sessionID: "ses_keep", error: { message: "boom run" } },
      });
      assert.ok(
        systemLines(e2eChat).some((line) => line === "Error: boom run"),
        "failed run shows the error line"
      );
      const historyBeforeErrorSend = historyEventConnects.length;
      e2eChat.input.value = "after error";
      e2eChat.sendBtn.dispatch("click");
      await Promise.all(e2ePending.splice(0));
      assert.ok(
        systemLines(e2eChat).some((line) => line === "Error: boom run"),
        "Error line stays after another send"
      );
      assert.strictEqual(
        historyEventConnects.length,
        historyBeforeErrorSend,
        "send after error stays on the light path"
      );
    } finally {
      provider.post = savedPostImpl;
      promptResponseID = "";
    }

    // 13k. queueDelivered with no queue text still moves a linked pending
    //      local bubble; duplicate unlinked text prefers the most recent one.
    const noTextChat = loadChat();
    noTextChat.receive({
      type: "history",
      messages: [
        { id: "u0", role: "user", text: "q" },
        { id: "a0", role: "assistant", text: "a" },
      ],
    });
    noTextChat.receive({
      type: "userMessage",
      message: { id: "local-pending", role: "user", text: "pending" },
    });
    noTextChat.receive({
      type: "userMessageLinked",
      id: "local-pending",
      inboxID: "inbox_empty",
    });
    noTextChat.receive({ type: "assistantStart", id: "a_later" });
    noTextChat.receive({ type: "delta", id: "a_later", text: "later" });
    noTextChat.receive({ type: "queueDelivered", id: "inbox_empty", text: "" });
    assert.strictEqual(
      userBubbles(noTextChat).filter((node) => node.children[1].textContent === "pending").length,
      1,
      "empty queue text does not duplicate a linked pending bubble"
    );
    assert.strictEqual(userBubbles(noTextChat)[1].dataset.id, "local-pending");
    assert.strictEqual(
      noTextChat.messagesEl.children[noTextChat.messagesEl.children.length - 1].dataset.id,
      "local-pending",
      "linked pending bubble is moved to the end even with empty text"
    );

    const recentChat = loadChat();
    recentChat.receive({
      type: "history",
      messages: [
        { id: "u0", role: "user", text: "q" },
        { id: "a0", role: "assistant", text: "a" },
      ],
    });
    recentChat.receive({
      type: "userMessage",
      message: { id: "local-old", role: "user", text: "same" },
    });
    recentChat.receive({
      type: "userMessage",
      message: { id: "local-new", role: "user", text: "same" },
    });
    recentChat.receive({ type: "assistantStart", id: "a_tail" });
    recentChat.receive({ type: "delta", id: "a_tail", text: "tail" });
    recentChat.receive({ type: "queueDelivered", id: "inbox_recent", text: "same" });
    const recentIds = recentChat.messagesEl.children
      .filter((node) => node.dataset && node.dataset.id)
      .map((node) => node.dataset.id);
    assert.strictEqual(
      recentIds[recentIds.length - 1],
      "local-new",
      "most recent unlinked bubble with the same text is moved"
    );
    assert.strictEqual(
      userBubbles(recentChat).filter((node) => node.children[1].textContent === "same").length,
      2
    );

    // 13l. cancelQueue removes the queued user bubble by id or link.
    inboxRows = [];
    provider.queue = [{ id: "inbox_cancel", text: "queued cancel", delivery: "queue" }];
    posted.length = 0;
    await provider.cancelQueue("inbox_cancel");
    assert.deepStrictEqual(provider.queue, []);
    assert.ok(
      posted.some(
        (item) => item.type === "queueCancelled" && item.id === "inbox_cancel"
      )
    );
    assert.ok(posted.some((item) => item.type === "queue"));

    const cancelChat = loadChat();
    cancelChat.receive({
      type: "history",
      messages: [
        { id: "u0", role: "user", text: "q" },
        { id: "a0", role: "assistant", text: "a" },
      ],
    });
    cancelChat.receive({
      type: "userMessage",
      message: { id: "local-cancel", role: "user", text: "queued cancel" },
    });
    cancelChat.receive({
      type: "userMessageLinked",
      id: "local-cancel",
      inboxID: "inbox_cancel",
    });
    cancelChat.receive({
      type: "userMessage",
      message: { id: "inbox_cancel_id", role: "user", text: "by id" },
    });
    cancelChat.receive({
      type: "queue",
      items: [
        { id: "inbox_cancel", text: "queued cancel", delivery: "queue" },
        { id: "inbox_cancel_id", text: "by id", delivery: "queue" },
      ],
    });
    cancelChat.receive({ type: "queueCancelled", id: "inbox_cancel" });
    assert.deepStrictEqual(
      userBubbles(cancelChat).map((node) => node.dataset.id),
      ["u0", "inbox_cancel_id"]
    );
    cancelChat.receive({ type: "queueCancelled", id: "inbox_cancel_id" });
    assert.deepStrictEqual(
      userBubbles(cancelChat).map((node) => node.dataset.id),
      ["u0"]
    );

    // 13m. cancelQueue racing with delivery: once delivered, the late cancel
    //      does nothing and the delivered bubble stays. This also covers an
    //      empty queueDelivered text with an unlinked local bubble whose text
    //      is only in the queue, through the real provider+chat wiring.
    provider.sessionID = "ses_keep";
    state["opencodeChat.sessionID"] = "ses_keep";
    provider.queue = [];
    const raceChat = loadChat();
    const savedPostRace = provider.post;
    provider.post = (type, payload = {}) => {
      posted.push({ type, ...payload });
      raceChat.receive({ type, ...payload });
    };
    const originalJsonRace = provider.server.json;
    let releaseDelete = null;
    let markDeleteStarted = null;
    const deleteStarted = new Promise((resolve) => {
      markDeleteStarted = resolve;
    });
    const deleteGate = new Promise((resolve) => {
      releaseDelete = resolve;
    });
    provider.server.json = async function (pathname, options) {
      if (
        options &&
        options.method === "DELETE" &&
        /\/inbox\//.test(String(pathname || ""))
      ) {
        markDeleteStarted();
        await deleteGate;
        return null;
      }
      return originalJsonRace.apply(this, arguments);
    };
    try {
      provider.onEvent({
        type: "session.inbox.enqueued",
        data: {
          sessionID: "ses_keep",
          inboxID: "inbox_race",
          item: { payload: { text: "queued race" }, delivery: "queue" },
        },
      });
      provider.post("userMessage", {
        message: { id: "local-race", role: "user", text: "queued race" },
      });
      provider.post("assistantStart", { id: "a_race_before" });
      provider.post("delta", { id: "a_race_before", text: "before" });
      // The extension queue loses the text; the webview queue still has it.
      provider.queue[0] = { ...provider.queue[0], text: "" };
      posted.length = 0;
      const cancelPromise = provider.cancelQueue("inbox_race");
      await deleteStarted;
      provider.onEvent({
        type: "session.inbox.delivered",
        data: { sessionID: "ses_keep", inboxID: "inbox_race" },
      });
      releaseDelete();
      releaseDelete = null;
      await cancelPromise;
      const raceDelivered = posted.find(
        (item) => item.type === "queueDelivered" && item.id === "inbox_race"
      );
      assert.ok(raceDelivered, "delivery posts queueDelivered");
      assert.strictEqual(raceDelivered.text, "", "queueDelivered carries empty text");
      assert.ok(
        !posted.some(
          (item) => item.type === "queueCancelled" && item.id === "inbox_race"
        ),
        "late cancel after delivery does not post queueCancelled"
      );
      const raceBubbles = userBubbles(raceChat).filter(
        (node) => node.children[1].textContent === "queued race"
      );
      assert.strictEqual(
        raceBubbles.length,
        1,
        "delivered bubble stays exactly once after the racing cancel"
      );
      assert.strictEqual(raceBubbles[0].dataset.id, "local-race");
      assert.strictEqual(
        raceChat.messagesEl.children[raceChat.messagesEl.children.length - 1].dataset.id,
        "local-race",
        "delivered bubble with empty text is moved to the end"
      );
    } finally {
      if (releaseDelete) releaseDelete();
      provider.server.json = originalJsonRace;
      provider.post = savedPostRace;
    }

    // 13n. A send while load A is in flight waits for the load B chained by a
    //      ready that arrives during A: prompt after B, exactly one bubble.
    await establish();
    historyRows = [];
    const loadRaceChat = loadChat();
    const savedPostLoad = provider.post;
    const loadRacePending = [];
    provider.post = (type, payload = {}) => {
      posted.push({ type, ...payload });
      loadRaceChat.receive({ type, ...payload });
    };
    loadRaceChat.setOnPost((message) => {
      if (message.type === "ready") return undefined;
      const promise = provider.onMessage(message);
      loadRacePending.push(promise);
      return promise;
    });
    const originalRefreshForLoad = provider.refreshInbox;
    let releaseLoadA = null;
    const loadGate = new Promise((resolve) => {
      releaseLoadA = resolve;
    });
    let heldLoadA = false;
    provider.refreshInbox = async function (...args) {
      if (!heldLoadA) {
        heldLoadA = true;
        await loadGate;
      }
      return originalRefreshForLoad.apply(this, args);
    };
    try {
      posted.length = 0;
      promptBodies.length = 0;
      const loadA = provider.ensureReady();
      await waitFor(
        () => posted.some((item) => item.type === "history"),
        4000,
        "load A posted history"
      );
      loadRaceChat.input.value = "during load";
      loadRaceChat.sendBtn.dispatch("click");
      const sendDuringLoad = loadRacePending[0];
      assert.ok(sendDuringLoad, "send during load started");
      const viewBeforeReady = provider.viewEpoch;
      const readyDuringLoad = provider.onMessage({ type: "ready" });
      await waitFor(
        () => provider.viewEpoch > viewBeforeReady,
        2000,
        "ready during load bumped the view"
      );
      releaseLoadA();
      releaseLoadA = null;
      await Promise.all([loadA, readyDuringLoad, sendDuringLoad]);
      provider.refreshInbox = originalRefreshForLoad;
      const historyPosts = posted.filter((item) => item.type === "history");
      assert.ok(historyPosts.length >= 2, "both loads posted history");
      const lastHistoryIndex = posted.map((item) => item.type).lastIndexOf("history");
      const sentUserIndex = posted.findIndex(
        (item) => item.type === "userMessage" && item.message.text === "during load"
      );
      assert.ok(sentUserIndex >= 0, "send posted the user bubble");
      assert.ok(
        sentUserIndex > lastHistoryIndex,
        "send posts the user bubble after the chained load history"
      );
      assert.ok(
        promptBodies.some((body) => body.text === "during load"),
        "prompt was posted"
      );
      assert.strictEqual(
        userBubbles(loadRaceChat).filter(
          (node) => node.children[1].textContent === "during load"
        ).length,
        1,
        "exactly one user bubble remains after both loads"
      );
    } finally {
      if (releaseLoadA) releaseLoadA();
      provider.refreshInbox = originalRefreshForLoad;
      provider.post = savedPostLoad;
    }

    // 13o. Concurrent ready + stop in the same load window: interrupt fires
    //      once after the chained load for the current view, status ends
    //      connected, and a later bubble is not cleared by the chained load.
    await establish();
    historyRows = [];
    const stopRaceChat = loadChat();
    const savedPostStop = provider.post;
    provider.post = (type, payload = {}) => {
      posted.push({ type, ...payload });
      stopRaceChat.receive({ type, ...payload });
    };
    const orderStop = [];
    const originalLoadHistoryStop = provider.loadHistory;
    provider.loadHistory = async function (...args) {
      orderStop.push("history");
      return originalLoadHistoryStop.apply(this, args);
    };
    const originalJsonStop = provider.server.json;
    provider.server.json = async function (pathname, options) {
      if (/\/interrupt$/.test(String(pathname || ""))) orderStop.push("interrupt");
      return originalJsonStop.apply(this, arguments);
    };
    const originalRefreshStop = provider.refreshInbox;
    let releaseStopLoadA = null;
    const stopLoadGate = new Promise((resolve) => {
      releaseStopLoadA = resolve;
    });
    let heldStopLoadA = false;
    provider.refreshInbox = async function (...args) {
      if (!heldStopLoadA) {
        heldStopLoadA = true;
        await stopLoadGate;
      }
      return originalRefreshStop.apply(this, args);
    };
    try {
      posted.length = 0;
      interruptCalls = 0;
      const loadA = provider.ensureReady();
      await waitFor(
        () => posted.some((item) => item.type === "history"),
        4000,
        "stop-race load A posted history"
      );
      const stopDuringLoad = provider.onMessage({ type: "stop" });
      const viewBeforeReady = provider.viewEpoch;
      const readyDuringStop = provider.onMessage({ type: "ready" });
      await waitFor(
        () => provider.viewEpoch > viewBeforeReady,
        2000,
        "ready during stop bumped the view"
      );
      releaseStopLoadA();
      releaseStopLoadA = null;
      await stopDuringLoad;
      provider.post("userMessage", {
        message: { id: "local_after_stop", role: "user", text: "after stop" },
      });
      await Promise.all([loadA, readyDuringStop]);
      assert.strictEqual(interruptCalls, 1, "interrupt is sent exactly once");
      assert.deepStrictEqual(
        orderStop,
        ["history", "history", "interrupt"],
        "interrupt is sent after the chained history load for the current view"
      );
      const statuses = posted
        .filter((item) => item.type === "status")
        .map((item) => item.state);
      assert.strictEqual(statuses[statuses.length - 1], "connected");
      assert.strictEqual(
        userBubbles(stopRaceChat).filter(
          (node) => node.children[1].textContent === "after stop"
        ).length,
        1,
        "bubble posted after stop is not cleared by the chained load"
      );
    } finally {
      if (releaseStopLoadA) releaseStopLoadA();
      provider.refreshInbox = originalRefreshStop;
      provider.server.json = originalJsonStop;
      provider.loadHistory = originalLoadHistoryStop;
      provider.post = savedPostStop;
    }
  } finally {
    await stopCurrent();
    provider.ensureReady = savedState3K.ensureReady;
    provider.post = savedState3K.post;
    provider.view = savedState3K.view;
    provider.server.url = savedState3K.serverUrl;
    provider.server.password = savedState3K.serverPassword;
    provider.server.version = savedState3K.serverVersion;
    provider.server.generation = savedState3K.serverGeneration;
    provider.mcpGeneration = savedState3K.mcpGeneration;
    provider.sessionID = savedState3K.sessionID;
    provider.running = savedState3K.running;
    provider.serverStopped = savedState3K.serverStopped;
    provider.forcedNative = savedState3K.forcedNative;
    provider.lifecycleEpoch = savedState3K.lifecycleEpoch;
    provider.webUrl = savedState3K.webUrl;
    provider.webSentUrl = savedState3K.webSentUrl;
    provider.reconcileText = savedState3K.reconcileText;
    provider.synced = savedState3K.synced;
    provider.viewEpoch = savedState3K.viewEpoch;
    provider.queue = savedState3K.queue;
    provider.ready = null;
    warningAnswer = savedWarning3K;
    promptResponseID = "";
    for (const key of Object.keys(settings)) delete settings[key];
    Object.assign(settings, savedSettings3K);
    eventFailures = [];
    eventConnects = 0;
    sessionGetStatus = 200;
    sessionLocation = null;
    sessionTime = null;
    historyRows = [];
    historyEventConnects = [];
    historyDelayMs = 0;
    infoDown = false;
    onEventConnect = null;
    for (const response of eventResponses) {
      if (!response.writableEnded) response.end();
    }
    eventResponses = [];
  }

  // 14. New while the previous session is still loading: the late history is
  //     dropped and the new session is not marked as already loaded.
  {
    const names = [
      "sessionID", "synced", "view", "serverStopped", "server", "post", "ensureSession",
      "refreshInbox", "refreshPermissions", "afterServerReady", "startPermissionPolling",
      "startEvents", "startReconcileText", "mode",
    ];
    const own = names.filter((name) => Object.hasOwn(provider, name));
    const saved = Object.fromEntries(own.map((name) => [name, provider[name]]));
    const sent = [];
    let answer;
    try {
      Object.assign(provider, {
        serverStopped: false,
        view: null,
        post: (type) => sent.push(type),
        server: {
          ensure: async () => {},
          json: () => new Promise((resolve) => (answer = resolve)),
        },
        ensureSession: async () => {},
        refreshInbox: async () => {},
        refreshPermissions: async () => {},
        afterServerReady: async () => {},
        startPermissionPolling: () => {},
        mode: () => "native",
        startEvents: () => null,
        startReconcileText: () => sent.push("reconcile"),
      });
      for (const load of ["ensureReadyInternal", "onStreamReconnect"]) {
        for (const leave of [true, false]) {
          sent.length = 0;
          answer = null;
          provider.sessionID = "ses_old";
          const done = provider[load]();
          await waitFor(() => answer, 2000, `${load}: history request`);
          if (leave) provider.sessionID = "ses_new";
          answer({ data: [{ id: "m1", type: "user", text: "OLD" }] });
          await done;
          assert.strictEqual(sent.includes("history"), !leave, `${load}: history ${leave}`);
          assert.strictEqual(Boolean(provider.synced), !leave, `${load}: synced ${leave}`);
          assert.ok(!(leave && sent.includes("reconcile")), `${load}: reconcile`);
        }
      }
    } finally {
      for (const name of names) delete provider[name];
      Object.assign(provider, saved);
    }
  }

  console.log("    chat extension draft / sendFailed OK");
  console.log("    chat extension MCP picker / stop server OK");
  console.log("    chat extension reconnect / config reset OK");
  console.log("    chat extension reconnect reload / outage / stopped ready OK");
  console.log("    chat extension view switch detach / fixed port wait OK");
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
