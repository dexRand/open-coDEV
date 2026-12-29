"use strict";

const vscode = require("vscode");
const { execFile, spawn } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const net = require("net");
const os = require("os");
const path = require("path");

const VIEW_ID = "opencodeChat.view";
const SESSION_KEY = "opencodeChat.sessionID";
const WEB_SEEN_KEY = "opencodeChat.webSeenVersion";
const FIRST_OPENING_MS = 1500;
const MCP_OFF_KEY = "opencodeChat.mcpOff";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sleepWithSignal = (ms, signal) =>
  new Promise((resolve, reject) => {
    const fail = () => {
      clearTimeout(timer);
      reject(signal.reason || new Error("Aborted"));
    };
    if (signal.aborted) {
      reject(signal.reason || new Error("Aborted"));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", fail);
      resolve();
    }, ms);
    signal.addEventListener("abort", fail, { once: true });
  });
function waitForStreamEnd(stream, timeoutMs) {
  if (!stream || stream.readableEnded || stream.destroyed) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let timer = null;
    const done = () => {
      clearTimeout(timer);
      stream.removeListener("end", done);
      stream.removeListener("close", done);
      resolve();
    };
    timer = setTimeout(done, timeoutMs);
    stream.once("end", done);
    stream.once("close", done);
  });
}
const enc = (value) => encodeURIComponent(value);
let localMessageSeq = 0;

function errorText(error) {
  if (error && typeof error === "object") {
    const message = error.message;
    if (message !== undefined && message !== null) {
      const text = String(message);
      if (text && text !== "[object Object]") return text;
    }
    try {
      const json = JSON.stringify(error);
      if (json && json !== "{}" && json !== "[object Object]") return json;
    } catch {}
    return "";
  }
  if (error === undefined || error === null) return "";
  const text = String(error);
  return text === "[object Object]" ? "" : text;
}

function toolText(data) {
  if (Array.isArray(data.content)) {
    const text = data.content
      .filter((part) => part && part.type === "text")
      .map((part) => String(part.text || ""))
      .join("");
    if (text) return text;
  }
  return errorText(data.error) || String(data.text || "");
}

function config() {
  return vscode.workspace.getConfiguration("opencodeChat");
}

function basicAuth(password) {
  if (!password) return {};
  return {
    Authorization:
      "Basic " + Buffer.from("opencode:" + password).toString("base64"),
  };
}

function secretsPath() {
  const configured = String(config().get("server.envFile") || "").trim();
  if (!configured) return "";
  if (configured === "~") return os.homedir();
  if (configured.startsWith("~/")) return path.join(os.homedir(), configured.slice(2));
  return configured;
}

function envValue(name) {
  const value = process.env[name];
  return value === undefined ? "" : String(value);
}

/* Read $NAME or ${NAME} at index i; null means leave the $ literal. */
function readVariable(raw, i) {
  if (raw[i + 1] === "{") {
    const match = raw.slice(i + 2).match(/^([A-Za-z_][A-Za-z0-9_]*)\}/);
    if (!match) return null;
    return { value: envValue(match[1]), next: i + 2 + match[0].length };
  }
  const match = raw.slice(i + 1).match(/^[A-Za-z_][A-Za-z0-9_]*/);
  if (!match) return null;
  return { value: envValue(match[0]), next: i + 1 + match[0].length };
}

/* Parse a secrets.env value like bash does for the safe subset we write:
 * single quotes literal, double quotes expand $NAME and \" \\ \$, unquoted
 * expands $NAME, backslash escapes and a leading ~. No command substitution. */
function parseSecretValue(raw) {
  let out = "";
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i];
    if (ch === "'") {
      const end = raw.indexOf("'", i + 1);
      if (end === -1) {
        out += raw.slice(i + 1);
        i = raw.length;
      } else {
        out += raw.slice(i + 1, end);
        i = end + 1;
      }
      continue;
    }
    if (ch === '"') {
      i += 1;
      while (i < raw.length && raw[i] !== '"') {
        const c = raw[i];
        if (c === "\\") {
          const next = raw[i + 1];
          if (next === '"' || next === "\\" || next === "$" || next === "`") {
            out += next;
            i += 2;
            continue;
          }
          out += "\\";
          i += 1;
          continue;
        }
        if (c === "$") {
          const variable = readVariable(raw, i);
          if (variable) {
            out += variable.value;
            i = variable.next;
            continue;
          }
        }
        out += c;
        i += 1;
      }
      if (i < raw.length) i += 1;
      continue;
    }
    if (ch === "\\") {
      if (i + 1 < raw.length) {
        out += raw[i + 1];
        i += 2;
      } else {
        out += "\\";
        i += 1;
      }
      continue;
    }
    if (ch === "~" && i === 0 && (raw.length === 1 || raw[1] === "/")) {
      out += os.homedir();
      i += 1;
      continue;
    }
    if (ch === "$") {
      const variable = readVariable(raw, i);
      if (variable) {
        out += variable.value;
        i = variable.next;
        continue;
      }
    }
    out += ch;
    i += 1;
  }
  return out;
}

/* Load KEY=VALUE from secrets.env without logging values. */
function loadSecrets() {
  const file = secretsPath();
  if (!file || !fs.existsSync(file)) return {};
  const secrets = {};
  let raw = "";
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch {
    return {};
  }
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const match = trimmed.match(
      /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/
    );
    if (!match) continue;
    secrets[match[1]] = parseSecretValue(match[2].trim());
  }
  return secrets;
}

function runCommand(command, args, timeoutMs) {
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      { timeout: timeoutMs, env: { ...process.env, NO_COLOR: "1" } },
      (error, stdout, stderr) => {
        const code = error ? (typeof error.code === "number" ? error.code : 1) : 0;
        resolve({ code, output: String(stdout || "") + String(stderr || "") });
      }
    );
  });
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

class ServerManager {
  constructor(context, output) {
    this.context = context;
    this.output = output;
    this.proc = null;
    this.url = "";
    this.password = "";
    this.version = "";
    this.starting = null;
    this.onExit = null;
    this.stopping = false;
    this.generation = 0;
    this.startEpoch = 0;
    this.activeAbort = null;
    this.stoppedProc = null;
  }

  log(message) {
    this.output.appendLine(`[server] ${message}`);
  }

  async ensure() {
    if (this.starting) return this.starting;
    const promise = this.startInternal().finally(() => {
      if (this.starting === promise) this.starting = null;
    });
    this.starting = promise;
    return promise;
  }

  async startInternal() {
    const epoch = this.startEpoch;
    const abort = new AbortController();
    this.activeAbort = abort;
    const isCurrent = () => epoch === this.startEpoch && !abort.signal.aborted;
    const cancelled = () =>
      abort.signal.reason instanceof Error
        ? abort.signal.reason
        : new Error("Avvio del server annullato.");
    try {
      this.stopping = false;
      const configuredUrl = String(config().get("server.url") || "").trim();
      if (configuredUrl) {
        // ensure() passes here on every request: count a new "start" only when
        // the server changed (or after stop() cleared the URL).
        const url = configuredUrl.replace(/\/+$/, "");
        const changed = this.url !== url;
        this.url = url;
        this.password = String(config().get("server.password") || "");
        try {
          await this.waitForHealth(8000, { signal: abort.signal });
        } catch (error) {
          if (isCurrent()) this.url = "";
          throw error;
        }
        if (!isCurrent()) throw cancelled();
        if (changed) this.generation += 1;
        return this;
      }

      if (this.url) {
        const probingUrl = this.url;
        const probingProc = this.proc;
        let probeError = null;
        try {
          const response = await fetch(probingUrl + "/api/info", {
            headers: this.headers(),
            signal: abort.signal,
          });
          if (!isCurrent()) throw cancelled();
          if (response.ok) {
            try {
              const info = await response.json();
              if (!isCurrent()) throw cancelled();
              this.version = String(info?.version || this.version || "");
            } catch (error) {
              if (!isCurrent()) throw error;
              // keep the previous version
            }
            return this;
          }
        } catch (error) {
          if (!isCurrent()) throw cancelled();
          probeError = error;
        }
        if (probeError) {
          if (this.url !== probingUrl || this.proc !== probingProc) {
            throw Object.assign(probeError, { serverGone: !this.url });
          }
          if (
            probingProc &&
            probingProc.exitCode === null &&
            probingProc.signalCode === null
          ) {
            await new Promise((resolve) => {
              let timer = null;
              const done = () => {
                clearTimeout(timer);
                probingProc.removeListener("exit", done);
                abort.signal.removeEventListener("abort", done);
                resolve();
              };
              timer = setTimeout(done, 150);
              probingProc.once("exit", done);
              abort.signal.addEventListener("abort", done, { once: true });
            });
            if (!isCurrent()) throw cancelled();
            if (this.url !== probingUrl || this.proc !== probingProc) {
              throw Object.assign(probeError, { serverGone: !this.url });
            }
          }
          this.stopProcess();
          if (!isCurrent()) throw cancelled();
        }
      }

      if (!config().get("server.autoStart")) {
        throw new Error(
          "Server OpenCode non avviato. Abilita opencodeChat.server.autoStart o imposta opencodeChat.server.url."
        );
      }

      const configuredPort = Number(config().get("server.port") || 0) || 0;
      const port = configuredPort || (await freePort());
      if (!isCurrent()) throw cancelled();
      if (configuredPort) {
        await this.waitForStoppedProcess(abort.signal);
        if (!isCurrent()) throw cancelled();
      }
      const password = crypto.randomBytes(24).toString("hex");
      const command = String(config().get("server.command") || "opencode");
      const cwd =
        vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || process.cwd();
      const secrets = loadSecrets();
      const secretCount = Object.keys(secrets).length;

      this.log(
        `starting: ${command} serve --port ${port} (cwd ${cwd}, secrets: ${secretCount})`
      );
      const proc = spawn(
        command,
        ["serve", "--port", String(port), "--hostname", "127.0.0.1"],
        {
          cwd,
          env: { ...process.env, ...secrets, OPENCODE_SERVER_PASSWORD: password },
          detached: process.platform !== "win32",
          stdio: ["ignore", "pipe", "pipe"],
        }
      );
      this.proc = proc;
      this.url = `http://127.0.0.1:${port}`;
      this.password = password;
      let ready = false;
      const stderr = { text: "" };

      proc.stdout.on("data", (chunk) =>
        this.log("stdout: " + String(chunk).trim())
      );
      proc.stderr.on("data", (chunk) => {
        stderr.text += String(chunk);
        this.log("stderr: " + String(chunk).trim());
      });
      proc.on("error", (error) => {
        this.log("spawn error: " + error.message);
        if (this.proc === proc) {
          this.proc = null;
          this.url = "";
          this.password = "";
          this.version = "";
        }
      });
      proc.on("exit", (code, signal) => {
        this.log(`exit code=${code} signal=${signal}`);
        const wasCurrent = this.proc === proc;
        if (wasCurrent) {
          this.proc = null;
          this.url = "";
          this.password = "";
          this.version = "";
        }
        if (wasCurrent && ready && this.onExit && !this.stopping) {
          this.onExit(code, signal);
        }
      });

      try {
        await this.waitForHealth(45000, {
          signal: abort.signal,
          proc,
          command,
          port: configuredPort,
          stderr,
        });
      } catch (error) {
        if (this.proc === proc) this.stopProcess();
        throw error;
      }
      if (!isCurrent()) throw cancelled();
      ready = true;
      this.generation += 1;
      this.log(`pronto: ${this.url} (OpenCode ${this.version || "?"})`);
      return this;
    } finally {
      if (this.activeAbort === abort) this.activeAbort = null;
    }
  }

  async waitForHealth(timeoutMs, options = {}) {
    const outer = options.signal || null;
    const proc = options.proc || null;
    const command = options.command === undefined ? "" : String(options.command);
    const fixedPort = Number(options.port || 0) || 0;
    const stderr = options.stderr || null;
    const controller = new AbortController();
    let reason = null;
    let exitAbort = false;
    let exitInfo = null;
    let timedOut = false;
    const abortWith = (error) => {
      if (controller.signal.aborted) return;
      reason = error instanceof Error ? error : new Error(String(error));
      controller.abort(reason);
    };
    const onOuterAbort = () => {
      if (exitAbort) return;
      abortWith(outer.reason || new Error("Avvio del server annullato."));
    };
    if (outer) {
      if (outer.aborted) onOuterAbort();
      else outer.addEventListener("abort", onOuterAbort, { once: true });
    }
    const exitError = async () => {
      await waitForStreamEnd(proc && proc.stderr, 250);
      const code = exitInfo ? exitInfo.code : null;
      const signal = exitInfo ? exitInfo.signal : null;
      const detail =
        code !== null && code !== undefined
          ? `code ${code}`
          : signal
          ? `signal ${signal}`
          : "unknown";
      let stderrText = stderr ? String(stderr.text || "").trim() : "";
      if (stderrText.length > 300) stderrText = stderrText.slice(-300);
      let text = `The OpenCode server exited during start (${detail})`;
      if (stderrText) text += `: ${stderrText}`;
      text += `. Details in Output → OpenCode Chat.`;
      if (fixedPort) {
        text += ` Port ${fixedPort} may already be in use (opencodeChat.server.port).`;
      }
      return new Error(text);
    };
    const onExit = (code, signal) => {
      if (controller.signal.aborted) return;
      exitAbort = true;
      exitInfo = { code, signal };
      controller.abort(new Error("OpenCode exited."));
    };
    const onError = (error) =>
      abortWith(
        new Error(
          `Could not run "${command}": ${error.message}. Check opencodeChat.server.command.`
        )
      );
    if (proc) {
      if (proc.exitCode !== null || proc.signalCode !== null) {
        onExit(proc.exitCode, proc.signalCode);
      } else {
        proc.once("exit", onExit);
        proc.once("error", onError);
      }
    }
    const started = Date.now();
    const deadline = setTimeout(() => {
      if (controller.signal.aborted) return;
      timedOut = true;
      abortWith(new Error("timeout"));
    }, Math.max(0, timeoutMs));
    let lastError = "";
    const timeoutError = () =>
      new Error(
        `OpenCode non risponde (${lastError || "timeout"}). Controlla il comando opencodeChat.server.command.`
      );
    try {
      while (Date.now() - started < timeoutMs) {
        if (controller.signal.aborted) break;
        try {
          const response = await fetch(this.url + "/api/info", {
            headers: this.headers(),
            signal: controller.signal,
          });
          if (response.ok) {
            const info = await response.json();
            if (!controller.signal.aborted) {
              this.version = String(info?.version || "");
            }
            return;
          }
          lastError = `HTTP ${response.status}`;
        } catch (error) {
          if (controller.signal.aborted) break;
          lastError = error.message;
        }
        if (controller.signal.aborted) break;
        try {
          await sleepWithSignal(300, controller.signal);
        } catch {
          break;
        }
      }
      if (exitAbort) throw await exitError();
      if (timedOut) throw timeoutError();
      if (reason) throw reason;
      if (controller.signal.aborted) {
        throw controller.signal.reason || new Error("Avvio del server annullato.");
      }
      throw timeoutError();
    } finally {
      clearTimeout(deadline);
      if (outer) outer.removeEventListener("abort", onOuterAbort);
      if (proc) {
        proc.removeListener("exit", onExit);
        proc.removeListener("error", onError);
      }
    }
  }

  headers(extra) {
    return { ...basicAuth(this.password), ...(extra || {}) };
  }

  async request(pathname, options = {}) {
    await this.ensure();
    return fetch(this.url + pathname, {
      ...options,
      headers: this.headers(options.headers),
    });
  }

  async json(pathname, options = {}) {
    const response = await this.request(pathname, options);
    if (!response.ok) {
      let detail = "";
      try {
        detail = (await response.text()).slice(0, 500);
      } catch {}
      const error = new Error(
        `HTTP ${response.status}${detail ? ": " + detail : ""}`
      );
      error.status = response.status;
      throw error;
    }
    if (response.status === 204) return null;
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  }

  stopProcess() {
    const proc = this.proc;
    this.proc = null;
    this.url = "";
    this.password = "";
    this.version = "";
    if (!proc) return;
    this.stoppedProc = proc;
    try {
      if (process.platform !== "win32") process.kill(-proc.pid, "SIGTERM");
      else proc.kill("SIGTERM");
    } catch {
      try {
        proc.kill("SIGTERM");
      } catch {}
    }
  }

  waitForStoppedProcess(signal) {
    const proc = this.stoppedProc;
    if (
      !proc ||
      typeof proc.once !== "function" ||
      proc.exitCode !== null ||
      proc.signalCode !== null
    ) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      let timer = null;
      const done = () => {
        clearTimeout(timer);
        proc.removeListener("exit", done);
        signal.removeEventListener("abort", done);
        resolve();
      };
      timer = setTimeout(done, 3000);
      proc.once("exit", done);
      signal.addEventListener("abort", done, { once: true });
    });
  }

  stop() {
    this.stopping = true;
    this.startEpoch += 1;
    const abort = this.activeAbort;
    this.activeAbort = null;
    if (abort && !abort.signal.aborted) {
      abort.abort(new Error("Avvio del server annullato."));
    }
    this.starting = null;
    this.stopProcess();
  }
}

class EventStream {
  constructor(server, onEvent, onError, onReconnect, onFail) {
    this.server = server;
    this.onEvent = onEvent;
    this.onError = onError;
    this.onReconnect = onReconnect || (() => {});
    this.onFail = onFail || (() => {});
    this.controller = null;
    this.timer = null;
    this.running = false;
    this.open = false;
    this.attemptCount = 0;
    this.firstAttempt = null;
    this.settleFirst = null;
  }

  start() {
    this.stop();
    this.open = false;
    this.attemptCount = 0;
    this.running = true;
    this.firstAttempt = new Promise((resolve) => {
      this.settleFirst = resolve;
    });
    this.attempt();
    return this.firstAttempt;
  }

  finishFirstAttempt(error) {
    if (!error && !this.settleFirst) {
      // A later successful open clears the error of the first attempt, so
      // ensureReady stops skipping the session reload.
      this.firstAttempt = Promise.resolve(null);
      return;
    }
    if (error && !this.settleFirst) return;
    const settle = this.settleFirst;
    this.settleFirst = null;
    this.firstAttempt = Promise.resolve(error || null);
    settle(error || null);
  }

  attempt() {
    if (!this.running) return;
    if (this.controller) {
      try {
        this.controller.abort();
      } catch {}
    }
    const controller = new AbortController();
    this.controller = controller;
    const attemptNumber = (this.attemptCount += 1);
    this.connect(controller, attemptNumber)
      .then(() => {
        this.open = false;
        this.finishFirstAttempt(null);
        if (this.running) this.scheduleReconnect();
      })
      .catch((error) => {
        this.open = false;
        this.finishFirstAttempt(error);
        if (!this.running) return;
        this.onError(error);
        if (this.hasConfiguredUrl()) this.scheduleReconnect();
        else this.fail(error);
      });
  }

  hasConfiguredUrl() {
    return Boolean(String(config().get("server.url") || "").trim());
  }

  scheduleReconnect() {
    if (!this.running) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      if (!this.running) return;
      this.attempt();
    }, 2500);
  }

  fail(error) {
    this.stop();
    this.onFail(error);
  }

  async connect(controller, attemptNumber) {
    const response = await this.server.request("/api/event", {
      headers: { Accept: "text/event-stream" },
      signal: controller.signal,
    });
    if (!response.ok || !response.body) {
      throw new Error(`SSE HTTP ${response.status}`);
    }
    const reader = response.body.getReader();
    this.open = true;
    this.finishFirstAttempt(null);
    const shouldReload = attemptNumber > 1;
    if (shouldReload) {
      try {
        await this.onReconnect();
      } catch (error) {
        this.onError(error);
      }
    }
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      while (this.running) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let index;
        while ((index = buffer.indexOf("\n")) >= 0) {
          const line = buffer.slice(0, index).replace(/\r$/, "");
          buffer = buffer.slice(index + 1);
          if (!line.startsWith("data:")) continue;
          const data = line.slice(5).trim();
          if (!data) continue;
          try {
            this.onEvent(JSON.parse(data));
          } catch {}
        }
      }
    } catch (error) {
      if (this.running && !controller.signal.aborted) {
        this.onError(error);
      }
    }
  }

  stop() {
    this.running = false;
    this.open = false;
    this.finishFirstAttempt(new Error("Event stream stopped."));
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.controller) {
      this.controller.abort();
      this.controller = null;
    }
  }
}

class ChatProvider {
  constructor(context, server, output) {
    this.context = context;
    this.server = server;
    this.output = output;
    this.view = null;
    this.sessionID = String(context.workspaceState.get(SESSION_KEY) || "");
    this.running = false;
    this.queue = [];
    this.events = null;
    this.ready = null;
    this.readyView = null;
    this.permissionTimer = null;
    this.webUrl = "";
    this.webSentUrl = "";
    this.serverStopped = false;
    this.mcpGeneration = -1;
    this.forcedNative = false;
    this.lifecycleEpoch = 0;
    this.reconcileText = null;
    this.synced = null;
    this.viewEpoch = 0;
  }

  mode() {
    if (this.forcedNative) return "native";
    return config().get("ui") === "native" ? "native" : "web";
  }

  /* True when the running server is at least major.minor.patch. */
  serverAtLeast(major, minor, patch = 0) {
    const version = String(this.server.version || "").replace(/^v/, "");
    const [a, b, c] = version.split(".").map((part) => Number.parseInt(part, 10) || 0);
    return (a - major || (b || 0) - minor || (c || 0) - patch) >= 0;
  }

  /* Since 2.6.1 the web UI warms up by calling every function of its WebAssembly
     program with wrong values and catching the errors. In a webview that can kill
     the process (DedicatedWorker segfault). Since 2.6.3 ?warm=0 turns it off, see
     withAuth. For the versions in between: use the native view. */
  webCanCrash() {
    return this.serverAtLeast(2, 6) && !this.serverAtLeast(2, 6, 3);
  }

  /* Switch to the native view for this session and explain how to keep the web UI
     (another OpenCode version, or opencodeChat.webOnNewServers to try anyway). */
  async fallbackToNative() {
    this.forcedNative = true;
    this.output.appendLine(
      `[web] OpenCode ${this.server.version} web UI is unsafe in the webview; using the native chat`
    );
    this.resetView();
    const pick = await vscode.window.showWarningMessage(
      `OpenCode ${this.server.version}: the full web UI can freeze the editor, so the chat uses the native view. ` +
        "To keep the web UI, update OpenCode to 2.6.3 or later and reload the window, " +
        "or try it anyway with opencodeChat.webOnNewServers. The \u29c9 button opens it in your browser.",
      "Open setting",
      "Try web UI anyway"
    );
    if (pick === "Open setting") {
      await vscode.commands.executeCommand(
        "workbench.action.openSettings",
        "opencodeChat.server.command"
      );
    } else if (pick === "Try web UI anyway") {
      await config().update("webOnNewServers", true, vscode.ConfigurationTarget.Global);
    }
  }

  resolveWebviewView(view) {
    this.view = view;
    this.webSentUrl = "";
    this.viewEpoch += 1;
    this.synced = null;
    view.webview.options = {
      enableScripts: true,
      localResourceRoots: [
        vscode.Uri.joinPath(this.context.extensionUri, "media"),
      ],
    };
    view.webview.html = this.html(view.webview, this.mode());
    view.webview.onDidReceiveMessage(
      (message) => this.onMessage(message),
      null,
      this.context.subscriptions
    );
    view.onDidDispose(() => {
      this.view = null;
    });
    if (this.mode() === "native") this.postAppearance();
  }

  resetView() {
    this.webUrl = "";
    this.webSentUrl = "";
    this.viewEpoch += 1;
    this.synced = null;
    if (this.mode() === "web") {
      this.events?.stop();
      this.events = null;
    }
    if (!this.view) return;
    this.view.webview.html = this.html(this.view.webview, this.mode());
    if (this.mode() === "native") this.postAppearance();
  }

  html(webview, mode) {
    const media = vscode.Uri.joinPath(this.context.extensionUri, "media");
    const nonce = crypto.randomBytes(24).toString("base64");
    const base = mode === "web" ? "web" : "chat";
    const css = webview.asWebviewUri(vscode.Uri.joinPath(media, `${base}.css`));
    const js = webview.asWebviewUri(vscode.Uri.joinPath(media, `${base}.js`));
    const mcpCss = webview.asWebviewUri(vscode.Uri.joinPath(media, "mcp.css"));
    const mcpJs = webview.asWebviewUri(vscode.Uri.joinPath(media, "mcp.js"));
    const template = fs.readFileSync(
      vscode.Uri.joinPath(media, `${base}.html`).fsPath,
      "utf8"
    );
    return template
      .replaceAll("{{cspSource}}", webview.cspSource)
      .replaceAll("{{nonce}}", nonce)
      .replaceAll("{{cssUri}}", css.toString())
      .replaceAll("{{jsUri}}", js.toString())
      .replaceAll("{{mcpCssUri}}", mcpCss.toString())
      .replaceAll("{{mcpJsUri}}", mcpJs.toString());
  }

  post(type, payload = {}) {
    this.view?.webview.postMessage({ type, ...payload });
  }

  postAppearance() {
    this.post("appearance", {
      theme: config().get("theme") || "auto",
      fontFamily: String(config().get("fontFamily") || ""),
      fontSize: Number(config().get("fontSize") || 13),
      delivery: config().get("delivery") || "queue",
    });
  }

  postStatus(state, detail = "") {
    this.post("status", { state, detail });
  }

  async reveal() {
    await vscode.commands.executeCommand(`${VIEW_ID}.focus`);
    if (this.mode() === "web") await this.ensureWeb(false);
    else await this.ensureConnected();
  }

  ensureReady() {
    const view = this.viewEpoch;
    if (this.ready && this.readyView === view) return this.ready;
    const previous = this.ready;
    const load = async () => {
      if (previous) {
        try {
          await previous;
        } catch {}
      }
      if (this.viewEpoch !== view) return;
      return this.ensureReadyInternal(view);
    };
    const promise = load().finally(() => {
      if (this.ready === promise) {
        this.ready = null;
        this.readyView = null;
      }
    });
    this.ready = promise;
    this.readyView = view;
    return promise;
  }

  markSynced(epoch = this.lifecycleEpoch, view = this.viewEpoch) {
    this.synced = {
      generation: this.server.generation,
      sessionID: this.sessionID,
      epoch,
      view,
    };
  }

  /* Light path for actions that do not need a full history reload: only make
     sure the server is up when this session is already loaded in the current
     webview on the same server generation with an open event stream. */
  async ensureConnected() {
    const entryEpoch = this.lifecycleEpoch;
    while (this.ready && this.readyView === this.viewEpoch) {
      await this.ready;
      // Stopped or restarted meanwhile: do not start a server on our own.
      if (this.lifecycleEpoch !== entryEpoch) return;
    }
    const synced = this.synced;
    const generation = this.server.generation;
    const epoch = this.lifecycleEpoch;
    const view = this.viewEpoch;
    const sessionID = this.sessionID;
    if (
      synced &&
      synced.generation === generation &&
      synced.sessionID === sessionID &&
      synced.epoch === epoch &&
      synced.view === view &&
      this.events &&
      this.events.open &&
      !this.serverStopped
    ) {
      try {
        await this.server.ensure();
      } catch (error) {
        if (this.lifecycleEpoch === epoch && !this.serverStopped) {
          this.output.appendLine(`[chat] ${error.stack || error.message}`);
          this.postStatus("error", error.message);
        }
        throw error;
      }
      while (this.ready && this.readyView === this.viewEpoch) {
        await this.ready;
      }
      if (
        this.lifecycleEpoch === epoch &&
        !this.serverStopped &&
        this.server.generation === generation &&
        this.sessionID === sessionID &&
        this.viewEpoch === view &&
        this.synced === synced &&
        this.events &&
        this.events.open
      ) {
        this.postStatus("connected");
        return;
      }
    }
    await this.ensureReady();
    while (this.ready && this.readyView === this.viewEpoch) {
      await this.ready;
    }
  }

  async ensureReadyInternal(view = this.viewEpoch) {
    const epoch = this.lifecycleEpoch;
    const viewForLoad = view;
    const current = () => this.lifecycleEpoch === epoch && !this.serverStopped;
    this.synced = null;
    try {
      this.serverStopped = false;
      this.postStatus("starting");
      await this.server.ensure();
      if (!current()) return;
      if (this.mode() === "web") return;
      const stream = this.startEvents();
      const firstError = stream ? await stream.firstAttempt : null;
      if (!current()) return;
      if (firstError) throw firstError;
      await this.ensureSession();
      if (!current()) return;
      const messages = await this.loadHistory();
      if (!current()) return;
      await this.refreshInbox();
      if (!current()) return;
      await this.refreshPermissions();
      if (!current()) return;
      this.afterServerReady().catch((error) =>
        this.output.appendLine(`[mcp] ${error.message}`)
      );
      this.startPermissionPolling();
      if (messages) this.markSynced(epoch, viewForLoad);
      this.postStatus("connected");
    } catch (error) {
      if (!current()) return;
      this.output.appendLine(`[chat] ${error.stack || error.message}`);
      this.postStatus("error", error.message);
      throw error;
    }
  }

  startEvents() {
    if (this.events) return this.events;
    let stream = null;
    stream = new EventStream(
      this.server,
      (event) => this.onEvent(event),
      (error) => this.output.appendLine(`[sse] ${error.message}`),
      () => this.onStreamReconnect(),
      (error) => {
        if (this.events !== stream) return;
        this.events.stop();
        this.events = null;
        this.running = false;
        this.post("running", { value: false });
        if (this.permissionTimer) {
          clearInterval(this.permissionTimer);
          this.permissionTimer = null;
        }
        this.postStatus(
          "error",
          error?.message || "Server OpenCode non risponde."
        );
      }
    );
    this.events = stream;
    stream.start();
    return stream;
  }

  startReconcileText(messages) {
    const states = new Map();
    for (const message of messages || []) {
      if (message?.role !== "assistant") continue;
      states.set(String(message.id), {
        snapshot: String(message.text || ""),
        pending: "",
        done: false,
      });
    }
    this.reconcileText = states;
  }

  reconcileDelta(id, delta) {
    const states = this.reconcileText;
    if (!states || !delta) return delta;
    const key = String(id);
    const state = states.get(key);
    if (!state || state.done) return delta;
    state.pending += delta;
    const snapshot = state.snapshot;
    const pending = state.pending;
    let mayBeCovered = false;
    for (
      let offset = 0;
      offset + pending.length <= snapshot.length;
      offset += 1
    ) {
      if (snapshot.startsWith(pending, offset)) {
        mayBeCovered = true;
        break;
      }
    }
    if (mayBeCovered) return "";
    let covered = 0;
    for (
      let length = Math.min(pending.length, snapshot.length);
      length > 0;
      length -= 1
    ) {
      if (snapshot.endsWith(pending.slice(0, length))) {
        covered = length;
        break;
      }
    }
    const remainder = pending.slice(covered);
    state.pending = "";
    state.done = true;
    return remainder;
  }

  async onStreamReconnect() {
    const epoch = this.lifecycleEpoch;
    const view = this.viewEpoch;
    const current = () => this.lifecycleEpoch === epoch && !this.serverStopped;
    this.synced = null;
    try {
      await this.ensureSession();
      if (!current()) return;
      const messages = await this.loadHistory();
      if (!current()) return;
      if (messages) this.startReconcileText(messages);
      await this.refreshInbox();
      if (!current()) return;
      await this.refreshPermissions();
      if (!current()) return;
      this.afterServerReady().catch((error) =>
        this.output.appendLine(`[mcp] ${error.message}`)
      );
      this.startPermissionPolling();
      if (messages) this.markSynced(epoch, view);
      this.postStatus("connected");
    } catch (error) {
      if (!current()) return;
      this.output.appendLine(`[chat] ${error.stack || error.message}`);
    }
  }

  baseUrl() {
    return this.server.url.replace(/\/+$/, "");
  }

  authToken() {
    if (!this.server.password) return "";
    return Buffer.from("opencode:" + this.server.password).toString("base64");
  }

  withAuth(url) {
    if (this.serverAtLeast(2, 6, 3)) {
      url += (url.includes("?") ? "&" : "?") + "warm=0"; // see webCanCrash
    }
    const token = this.authToken();
    if (!token) return url;
    return url + (url.includes("?") ? "&" : "?") + "auth_token=" + enc(token);
  }

  serverKey() {
    return Buffer.from(this.baseUrl())
      .toString("base64")
      .replace(/=+$/, "")
      .replace(/\+/g, "-")
      .replace(/\//g, "_");
  }

  buildBaseUrl() {
    return this.withAuth(this.baseUrl() + "/");
  }

  buildSessionUrl(sessionID) {
    if (this.serverAtLeast(2, 6)) {
      return this.withAuth(`${this.baseUrl()}/?session=${enc(sessionID)}`);
    }
    return this.withAuth(
      `${this.baseUrl()}/server/${this.serverKey()}/session/${enc(sessionID)}`
    );
  }

  /* The page of a version never opened before prepares its graphics, and on Windows
     that stopped the whole window for up to a minute. Say it before, once. */
  async warnFirstOpening() {
    const { version } = this.server;
    const seen = this.context.globalState.get(WEB_SEEN_KEY) || "";
    if (!this.serverAtLeast(2, 6, 3)) return;
    if (seen === version) {
      await this.firstOpening; // another call is still showing it
      return;
    }
    // Once the page loads, the window may be too busy to draw the message.
    this.firstOpening = new Promise((resolve) => setTimeout(resolve, FIRST_OPENING_MS));
    await this.context.globalState.update(WEB_SEEN_KEY, version);
    vscode.window.showInformationMessage(
      // What to do comes first: with other messages around the rest is cut.
      "If the window stops, choose Keep Waiting. " +
        `The first opening of OpenCode ${version} can take up to a minute.`
    );
    await this.firstOpening;
  }

  /* The page that was open, on the server of now: after a restart the port, the
     password and even the OpenCode version can be different. */
  currentWebUrl() {
    if (!this.webUrl) return this.buildBaseUrl();
    const url = new URL(this.webUrl);
    const id =
      url.searchParams.get("session") ||
      decodeURIComponent(url.pathname.match(/\/session\/([^/]+)$/)?.[1] || "");
    return id ? this.buildSessionUrl(id) : this.buildBaseUrl();
  }

  async ensureWeb(force) {
    if (this.mode() !== "web") return;
    const epoch = this.lifecycleEpoch;
    const current = () => this.lifecycleEpoch === epoch && !this.serverStopped;
    try {
      this.serverStopped = false;
      this.postStatus("starting", "starting server…");
      await this.server.ensure();
      if (!current()) return;
      if (this.webCanCrash() && !config().get("webOnNewServers")) {
        await this.fallbackToNative();
        return;
      }
      this.afterServerReady().catch((error) =>
        this.output.appendLine(`[mcp] ${error.message}`)
      );
      let target;
      if (this.webUrl) {
        target = this.currentWebUrl();
      } else if (config().get("startInSession") !== false) {
        target = this.buildSessionUrl(await this.sessionForWeb());
      } else {
        target = this.buildBaseUrl();
      }
      if (!current()) return;
      this.webUrl = target;
      if (!force && this.webSentUrl === target) {
        this.postStatus("connected", "OpenCode");
        return;
      }
      await this.warnFirstOpening();
      if (!current()) return;
      this.output.appendLine(
        `[web] target: ${target.replace(/([?&])auth_token=[^&]*/, "$1auth_token=***")}`
      );
      this.post("webUrl", { url: target });
      this.webSentUrl = target;
      this.postStatus("connected", "OpenCode");
    } catch (error) {
      if (!current()) return;
      this.output.appendLine(`[web] ${error.stack || error.message}`);
      this.postStatus("error", error.message);
      throw error;
    }
  }

  async sessionForWeb() {
    if (this.sessionID) {
      try {
        const response = await this.server.json(
          `/api/session/${enc(this.sessionID)}`
        );
        if (response?.data?.id && this.sessionMatchesWorkspace(response.data)) {
          return this.sessionID;
        }
      } catch {}
    }
    const id = await this.createSessionRaw();
    this.sessionID = id;
    await this.context.workspaceState.update(SESSION_KEY, id);
    return id;
  }

  async newWebSession() {
    const id = await this.createSessionRaw();
    this.sessionID = id;
    await this.context.workspaceState.update(SESSION_KEY, id);
    this.webUrl = this.buildSessionUrl(id);
    this.webSentUrl = "";
    await this.ensureWeb(false);
  }

  async ensureSession() {
    if (this.sessionID) {
      let response = null;
      try {
        response = await this.server.json(
          `/api/session/${enc(this.sessionID)}`
        );
      } catch (error) {
        if (error?.status !== 404) throw error;
        this.sessionID = "";
      }
      if (this.sessionID) {
        const session = response?.data;
        if (session?.id && this.sessionMatchesWorkspace(session)) {
          this.setRunningFromSession(session);
          return;
        }
        this.sessionID = "";
      }
    }
    await this.createSession();
  }

  setRunningFromSession(session) {
    const busy = session?.time?.busy || 0;
    const idle = session?.time?.idle || 0;
    this.running = Boolean(busy && busy > idle);
    this.post("running", { value: this.running });
  }

  workspaceDirectory() {
    const folder = vscode.workspace.workspaceFolders?.[0];
    return folder ? folder.uri.fsPath : process.cwd();
  }

  sessionMatchesWorkspace(session) {
    const current = this.workspaceDirectory();
    const directory = session?.location?.directory;
    if (!current) return true;
    if (!directory) return false;
    return path.resolve(directory) === path.resolve(current);
  }

  async createSessionRaw() {
    const body = {};
    const directory = this.workspaceDirectory();
    if (directory) body.location = { directory };
    const agent = String(config().get("agent") || "").trim();
    if (agent) body.agent = agent;
    const model = String(config().get("model") || "").trim();
    if (model) {
      const parts = model.split("/");
      const providerID = parts.shift();
      if (providerID && parts.length) {
        body.model = { providerID, id: parts.join("/") };
      }
    }
    const response = await this.server.json("/api/session", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const session = response?.data ?? response;
    const id = String(session?.id || "");
    if (!id) throw new Error("OpenCode did not create the session.");
    return id;
  }

  async createSession() {
    const id = await this.createSessionRaw();
    this.sessionID = id;
    await this.context.workspaceState.update(SESSION_KEY, id);
    this.running = false;
    this.queue = [];
    this.reconcileText = null;
    this.synced = null;
    this.post("history", { messages: [] });
    this.post("running", { value: false });
    this.post("queue", { items: [] });
    this.post("permission", { items: [] });
  }

  // null when the user moved to another session meanwhile: its transcript
  // must not get these messages.
  async loadHistory() {
    if (!this.sessionID) return [];
    const sessionID = this.sessionID;
    const response = await this.server.json(
      `/api/session/${enc(sessionID)}/message`
    );
    if (this.sessionID !== sessionID) return null;
    const rows = Array.isArray(response?.data) ? response.data : [];
    const messages = [];
    for (const row of rows.slice().reverse()) {
      if (row.type === "user") {
        messages.push({
          id: row.id,
          role: "user",
          text: String(row.text || ""),
        });
      } else if (row.type === "assistant") {
        const content = Array.isArray(row.content) ? row.content : [];
        const text = content
          .filter((part) => part && part.type === "text")
          .map((part) => String(part.text || ""))
          .join("");
        const tools = [];
        let toolIndex = 0;
        for (const part of content) {
          if (!part || part.type !== "tool") continue;
          toolIndex += 1;
          const state = part.state || {};
          const status = state.status;
          tools.push({
            id: String(part.id || part.callID || `tool-${row.id}-${toolIndex}`),
            name: String(part.name || part.tool || "tool"),
            input: JSON.stringify(state.input ?? {}),
            ok: status === "completed" ? true : status === "error" ? false : null,
            text: toolText(state),
          });
        }
        messages.push({
          id: row.id,
          role: "assistant",
          text,
          model: row.model,
          cost: row.cost,
          tokens: row.tokens,
          tools,
        });
        if (row.error && row.error.type !== "aborted") {
          const errorMessage = errorText(row.error);
          if (errorMessage) {
            messages.push({
              id: `${row.id}-error`,
              role: "system",
              text: "Error: " + errorMessage,
            });
          }
        }
      }
    }
    this.post("history", { messages });
    return messages;
  }

  async refreshInbox() {
    if (!this.sessionID) return;
    try {
      const response = await this.server.json(
        `/api/session/${enc(this.sessionID)}/inbox`
      );
      const rows = Array.isArray(response?.data) ? response.data : [];
      this.queue = rows.map((row) => ({
        id: String(row.id || row.inboxID || ""),
        text: String(row.item?.payload?.text ?? row.payload?.text ?? row.text ?? ""),
        delivery: String(row.delivery || row.item?.delivery || "queue"),
      }));
      this.post("queue", { items: this.queue });
    } catch (error) {
      this.output.appendLine(`[inbox] ${error.message}`);
    }
  }

  startPermissionPolling() {
    if (this.permissionTimer) return;
    this.permissionTimer = setInterval(() => {
      if (this.running && this.server.url) {
        this.refreshPermissions().catch((error) =>
          this.output.appendLine(`[permission] ${error.message}`)
        );
      }
    }, 2500);
  }

  async refreshPermissions() {
    if (!this.sessionID) return;
    try {
      const response = await this.server.json(
        `/api/session/${enc(this.sessionID)}/permission`
      );
      const rows = Array.isArray(response?.data) ? response.data : [];
      const items = rows.map((row) => ({
        id: String(row.id || row.requestID || row.requestId || ""),
        action: String(row.action || row.permission || "tool"),
        resources: String(
          row.resources || row.resource || row.path || row.directory || ""
        ),
      }));
      this.post("permission", { items });
    } catch (error) {
      this.output.appendLine(`[permission] ${error.message}`);
    }
  }

  async replyPermission(requestID, decision) {
    if (!requestID) return;
    await this.ensureConnected();
    await this.server.json(
      `/api/session/${enc(this.sessionID)}/permission/${enc(requestID)}/reply`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision:
            decision === "always" || decision === "reject" ? decision : "once",
        }),
      }
    );
    await this.refreshPermissions();
  }

  async onMessage(message) {
    if (!message || typeof message.type !== "string") return;
    try {
      switch (message.type) {
        case "ready":
          this.viewEpoch += 1;
          this.synced = null;
          if (this.mode() === "web") {
            this.webSentUrl = "";
            await this.ensureWeb(false);
          } else {
            this.postAppearance();
            await this.ensureReady();
          }
          break;
        case "reloadWeb":
          await this.ensureWeb(true);
          break;
        case "openInTab":
          await this.openInTab();
          break;
        case "send":
          if (this.mode() === "native") {
            await this.send(String(message.text || ""), message.delivery);
          }
          break;
        case "stop":
          if (this.mode() === "web") await this.stopWeb();
          else await this.stop();
          break;
        case "newSession":
          if (this.mode() === "web") {
            await this.newWebSession();
          } else {
            await this.createSession();
            await this.loadHistory();
            this.postStatus("connected");
          }
          break;
        case "restartServer":
          await this.restart();
          break;
        case "cancelQueue":
          if (this.mode() === "native") {
            await this.cancelQueue(String(message.id || ""));
          }
          break;
        case "permissionReply":
          if (this.mode() === "native") {
            await this.replyPermission(
              String(message.id || ""),
              String(message.decision || "once")
            );
          }
          break;
        case "mcpToggle":
          await this.mcpPick();
          break;
        case "mcpRefresh":
          await this.refreshMcpState();
          break;
        case "mcpSet":
          await this.mcpSetOne(String(message.name || ""), Boolean(message.on));
          break;
        case "mcpAll":
          await this.mcpAll(message.action === "disconnect" ? "disconnect" : "connect");
          break;
        case "stopServer":
          await this.stopServer();
          break;
        case "retry":
          if (this.mode() === "web") await this.ensureWeb(true);
          else await this.ensureReady();
          break;
        default:
          break;
      }
    } catch (error) {
      this.output.appendLine(`[chat] ${error.stack || error.message}`);
      this.post("error", { message: error.message });
    }
  }

  async send(text, delivery) {
    const trimmed = text.trim();
    if (!trimmed) return;
    const seq = ++localMessageSeq;
    const localId = `local-${Date.now()}-${seq}`;
    const epoch = this.lifecycleEpoch;
    try {
      await this.ensureConnected().catch((error) => {
        // The server died just now: its exit cleared the address, start a new one.
        if (!error?.serverGone || this.lifecycleEpoch !== epoch || this.serverStopped) throw error;
        return this.ensureConnected();
      });
      if (this.lifecycleEpoch !== epoch || this.serverStopped) {
        this.post("sendFailed", { id: localId, seq, text: trimmed });
        return;
      }
      this.post("userMessage", {
        message: { id: localId, role: "user", text: trimmed },
      });
      const normalized = delivery === "steer" ? "steer" : "queue";
      const response = await this.server.json(`/api/session/${enc(this.sessionID)}/prompt`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: trimmed, delivery: normalized }),
      });
      const inboxID = String(response?.data?.id ?? response?.id ?? "");
      if (inboxID) {
        this.post("userMessageLinked", { id: localId, inboxID });
      }
    } catch (error) {
      const stoppedOrRestarted =
        this.lifecycleEpoch !== epoch || this.serverStopped;
      this.post("sendFailed", { id: localId, seq, text: trimmed });
      if (stoppedOrRestarted) return;
      throw error;
    }
    try {
      await this.refreshInbox();
    } catch (error) {
      this.output.appendLine(`[inbox] ${error.message}`);
    }
  }

  async stop() {
    if (!this.sessionID) return;
    const epoch = this.lifecycleEpoch;
    await this.ensureConnected();
    if (this.lifecycleEpoch !== epoch || this.serverStopped) return;
    await this.server.json(`/api/session/${enc(this.sessionID)}/interrupt`, {
      method: "POST",
    });
  }

  async stopWeb() {
    await this.server.ensure();
    let id = this.sessionID;
    try {
      const response = await this.server.json("/api/session?limit=50");
      const rows = Array.isArray(response?.data) ? response.data : [];
      const active = rows.find((session) => {
        const busy = session?.time?.busy || 0;
        const idle = session?.time?.idle || 0;
        return busy && busy > idle;
      });
      if (active?.id) id = active.id;
    } catch {}
    if (!id) return;
    await this.server.json(`/api/session/${enc(id)}/interrupt`, {
      method: "POST",
    });
  }

  async openInTab() {
    await this.server.ensure();
    const url = this.currentWebUrl();
    // Simple Browser is a webview too: use the system browser (remote windows
    // forward the localhost port).
    if (this.webCanCrash()) {
      await vscode.env.openExternal(vscode.Uri.parse(url));
      return;
    }
    try {
      await vscode.commands.executeCommand("simpleBrowser.show", url);
    } catch {
      await vscode.env.openExternal(vscode.Uri.parse(url));
    }
  }

  async cancelQueue(id) {
    if (!this.sessionID || !id) return;
    await this.server.json(
      `/api/session/${enc(this.sessionID)}/inbox/${enc(id)}`,
      { method: "DELETE" }
    );
    const stillQueued = this.queue.some((entry) => entry.id === id);
    this.queue = this.queue.filter((entry) => entry.id !== id);
    if (stillQueued) this.post("queueCancelled", { id: String(id) });
    await this.refreshInbox();
  }

  resetServerConnection() {
    this.lifecycleEpoch += 1;
    this.reconcileText = null;
    this.synced = null;
    this.events?.stop();
    this.events = null;
    this.server.stop();
    this.ready = null;
    this.readyView = null;
    this.webUrl = "";
    this.webSentUrl = "";
    this.forcedNative = false;
    this.resetView();
  }

  async restart() {
    this.lifecycleEpoch += 1;
    this.reconcileText = null;
    this.synced = null;
    this.postStatus("starting");
    this.events?.stop();
    this.events = null;
    this.server.stop();
    this.ready = null;
    this.readyView = null;
    this.webUrl = "";
    if (this.mode() === "web") await this.ensureWeb(true);
    else await this.ensureReady();
  }

  onEvent(event) {
    const data = event?.data || {};
    const sessionID = data.sessionID || event?.sessionID;
    if (sessionID && sessionID !== this.sessionID) return;

    switch (event.type) {
      case "session.execution.started":
        this.running = true;
        this.post("running", { value: true });
        this.refreshPermissions().catch(() => {});
        break;
      case "session.execution.succeeded":
      case "session.execution.failed":
      case "session.execution.interrupted":
        this.running = false;
        this.post("running", { value: false });
        this.post("permission", { items: [] });
        this.refreshInbox().catch(() => {});
        if (event.type === "session.execution.failed") {
          this.post("error", {
            message: errorText(data.error) || "Run failed",
          });
        }
        break;
      case "session.text.started":
        this.post("assistantStart", {
          id: data.assistantMessageID || "assistant",
        });
        break;
      case "session.text.delta": {
        const deltaID = data.assistantMessageID || "assistant";
        const delta = this.reconcileDelta(deltaID, String(data.delta || ""));
        if (delta) this.post("delta", { id: deltaID, text: delta });
        break;
      }
      case "session.text.ended": {
        const endedID = data.assistantMessageID || "assistant";
        const state = this.reconcileText?.get(String(endedID));
        if (state) {
          state.pending = "";
          state.done = true;
        }
        this.post("assistantEnd", {
          id: endedID,
          text: String(data.text || ""),
        });
        break;
      }
      case "session.step.ended":
        this.post("stepInfo", {
          id: data.assistantMessageID || "assistant",
          tokens: data.tokens,
          cost: data.cost,
        });
        break;
      case "session.tool.input.started":
        this.post("toolStart", {
          messageID: data.assistantMessageID || "assistant",
          id: data.id,
          name: data.name || "tool",
        });
        break;
      case "session.tool.input.ended":
        this.post("toolInput", {
          messageID: data.assistantMessageID || "assistant",
          id: data.id,
          text: String(data.text || ""),
        });
        break;
      case "session.tool.success":
      case "session.tool.failed":
      case "session.tool.denied":
        this.post("toolEnd", {
          messageID: data.assistantMessageID || "assistant",
          id: data.id,
          ok: event.type === "session.tool.success",
          text: toolText(data),
        });
        break;
      case "session.inbox.enqueued": {
        const item = {
          id: String(data.inboxID || ""),
          text: String(data.item?.payload?.text ?? ""),
          delivery: String(data.item?.delivery || "queue"),
        };
        if (item.id && !this.queue.some((entry) => entry.id === item.id)) {
          this.queue.push(item);
        }
        this.post("queueAdd", { item });
        break;
      }
      case "session.inbox.delivered": {
        const id = String(data.inboxID || "");
        const queued = this.queue.find((entry) => entry.id === id);
        const text = queued ? String(queued.text || "") : "";
        this.queue = this.queue.filter((entry) => entry.id !== id);
        this.post("queueDelivered", { id, text });
        this.post("queueRemove", { id });
        break;
      }
      case "permission.asked":
        this.refreshPermissions().catch(() => {});
        break;
      default:
        break;
    }
  }

  async addSelection() {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      vscode.window.showInformationMessage(
        "OpenCode: open a file and select some code."
      );
      return;
    }
    const selection = editor.selection;
    if (selection.isEmpty) {
      vscode.window.showInformationMessage(
        "OpenCode: select some code first."
      );
      return;
    }
    const document = editor.document;
    const text = document.getText(selection);
    const start = selection.start.line + 1;
    const end = selection.end.line + 1;
    const rel = vscode.workspace.asRelativePath(document.uri, false);
    const language = document.languageId || "";
    const block = `File: \`${rel}\` (lines ${start}-${end})\n\n\`\`\`${language}\n${text}\n\`\`\`\n`;
    if (this.mode() === "web") {
      await this.server.ensure();
      const id = await this.createSessionRaw();
      await this.server.json(`/api/session/${enc(id)}/prompt`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: block, delivery: "queue" }),
      });
      this.webUrl = this.buildSessionUrl(id);
      await this.reveal();
      return;
    }
    await this.reveal();
    this.post("prefill", { text: block });
  }

  async mcpRows() {
    if (this.serverStopped) return [];
    const response = await this.server.json("/api/mcp");
    return Array.isArray(response?.data) ? response.data : [];
  }

  /* OpenCode starts MCP servers lazily: right after the server boots,
     /api/mcp can be empty or still "pending". Poll briefly until it settles. */
  async mcpRowsSettled(attempts = 8) {
    let rows = [];
    for (let i = 0; i < attempts; i += 1) {
      rows = await this.mcpRows();
      const pending = rows.some((row) =>
        ["pending", "connecting", "starting"].includes(row?.status?.status)
      );
      if (rows.length && !pending) return rows;
      await sleep(750);
    }
    return rows;
  }

  mcpView(rows) {
    return rows.map((row) => ({
      name: String(row?.name || ""),
      status: String(row?.status?.status || ""),
      error: row?.status?.error ? String(row.status.error).slice(0, 300) : "",
    }));
  }

  postMcpRows(rows) {
    const view = this.mcpView(rows);
    this.post("mcpState", {
      rows: view,
      total: view.length,
      connected: view.filter((row) => row.status === "connected").length,
    });
  }

  async refreshMcpState(settle = false) {
    try {
      const rows = settle ? await this.mcpRowsSettled() : await this.mcpRows();
      this.postMcpRows(rows);
      return rows;
    } catch (error) {
      this.output.appendLine(`[mcp] state: ${error.message}`);
      return [];
    }
  }

  /* Names the user switched off in this workspace; re-applied after every
     server start so the choice survives restarts. */
  mcpOffList() {
    const value = this.context.workspaceState.get(MCP_OFF_KEY);
    return Array.isArray(value) ? value.map(String) : [];
  }

  async saveMcpOff(names) {
    await this.context.workspaceState.update(
      MCP_OFF_KEY,
      [...new Set(names)].filter(Boolean).sort()
    );
  }

  async afterServerReady() {
    if (this.mcpGeneration === this.server.generation) {
      await this.refreshMcpState();
      return;
    }
    this.mcpGeneration = this.server.generation;
    const rows = await this.refreshMcpState(true);
    const off = new Set(this.mcpOffList());
    const targets = rows.filter(
      (row) => off.has(String(row?.name || "")) && row?.status?.status === "connected"
    );
    if (!targets.length) return;
    for (const row of targets) {
      try {
        await this.mcpSet(String(row.name), "disconnect");
        this.output.appendLine(`[mcp] kept off: ${row.name}`);
      } catch (error) {
        this.output.appendLine(`[mcp] disconnect ${row.name}: ${error.message}`);
      }
    }
    await this.refreshMcpState();
  }

  async mcpSet(name, action) {
    await this.server.json(
      `/api/experimental/mcp/${enc(name)}/${action}`,
      { method: "POST" }
    );
  }

  async mcpSetOne(name, on) {
    if (!name) return;
    try {
      await this.mcpSet(name, on ? "connect" : "disconnect");
    } catch (error) {
      this.output.appendLine(
        `[mcp] ${on ? "connect" : "disconnect"} ${name}: ${error.message}`
      );
      vscode.window.showWarningMessage(
        `OpenCode: could not ${on ? "connect" : "disconnect"} ${name}. Details in Output → OpenCode Chat.`
      );
    }
    const off = new Set(this.mcpOffList());
    if (on) off.delete(name);
    else off.add(name);
    await this.saveMcpOff([...off]);
    await this.refreshMcpState();
  }

  async mcpAll(action) {
    const rows = await this.mcpRows();
    const targets =
      action === "disconnect"
        ? rows.filter((row) => row?.status?.status === "connected")
        : rows.filter((row) => row?.status?.status !== "connected");
    const off = new Set(this.mcpOffList());
    for (const row of rows) {
      const name = String(row?.name || "");
      if (action === "disconnect") off.add(name);
      else off.delete(name);
    }
    await this.saveMcpOff([...off]);
    if (!targets.length) {
      await this.refreshMcpState();
      return;
    }
    let failed = 0;
    for (const row of targets) {
      try {
        await this.mcpSet(String(row.name || ""), action);
      } catch (error) {
        failed += 1;
        this.output.appendLine(
          `[mcp] ${action} ${row.name || "?"}: ${error.message}`
        );
      }
    }
    if (failed) {
      vscode.window.showWarningMessage(
        `OpenCode: ${failed} MCP could not ${action}. Details in Output → OpenCode Chat.`
      );
    }
    await this.refreshMcpState();
  }

  /* Ctrl+Alt+M: pick which MCPs stay connected (instead of all on/off). */
  async mcpPick() {
    if (this.serverStopped) {
      vscode.window.showInformationMessage(
        "OpenCode: server stopped. Reopen the chat or press ↻ to restart it."
      );
      return;
    }
    await this.server.ensure();
    const rows = await this.mcpRowsSettled(4);
    this.postMcpRows(rows);
    if (!rows.length) {
      vscode.window.showInformationMessage(
        "OpenCode: no MCP configured. Add them from the open-coDEV Shop."
      );
      return;
    }
    const items = this.mcpView(rows).map((row) => ({
      label: row.name,
      name: row.name,
      description: row.status === "connected" ? "connected" : row.status || "?",
      detail: row.error || undefined,
      picked: row.status === "connected",
    }));
    const picked = await vscode.window.showQuickPick(items, {
      canPickMany: true,
      title: "OpenCode MCP servers",
      placeHolder: "Checked servers stay connected; the choice is kept for this workspace",
    });
    if (!picked) return;
    const want = new Set(picked.map((item) => item.name));
    let failed = 0;
    for (const item of items) {
      const connected = item.description === "connected";
      const keep = want.has(item.name);
      if (keep === connected) continue;
      try {
        await this.mcpSet(item.name, keep ? "connect" : "disconnect");
      } catch (error) {
        failed += 1;
        this.output.appendLine(`[mcp] ${item.name}: ${error.message}`);
      }
    }
    await this.saveMcpOff(items.filter((item) => !want.has(item.name)).map((item) => item.name));
    if (failed) {
      vscode.window.showWarningMessage(
        `OpenCode: ${failed} MCP could not change state. Details in Output → OpenCode Chat.`
      );
    }
    await this.refreshMcpState();
  }

  async mcpStatus() {
    if (this.serverStopped) {
      vscode.window.showInformationMessage(
        "OpenCode: server stopped. No MCP active."
      );
      return;
    }
    const rows = await this.mcpRows();
    if (!rows.length) {
      vscode.window.showInformationMessage(
        "OpenCode: no MCP configured."
      );
      return;
    }
    this.output.appendLine("[mcp] status:");
    for (const row of rows) {
      const state = row?.status?.status || "?";
      const error = row?.status?.error ? ` (${row.status.error})` : "";
      this.output.appendLine(`  ${row.name || "?"}: ${state}${error}`);
    }
    const connected = rows.filter(
      (row) => row?.status?.status === "connected"
    ).length;
    vscode.window.showInformationMessage(
      `OpenCode MCP: ${connected}/${rows.length} connected. Details in Output → OpenCode Chat.`
    );
  }

  /* OpenCode 2 also runs a background service (`opencode serve --service`),
     started by CLI commands such as `opencode mcp list`. It is separate from
     the server this extension spawns. */
  async backgroundServiceUrl() {
    const command = String(config().get("server.command") || "opencode");
    const result = await runCommand(command, ["service", "status"], 8000);
    const match = result.output.match(/https?:\/\/\S+/);
    return result.code === 0 && match ? match[0] : "";
  }

  async stopServer() {
    let serviceUrl = "";
    try {
      serviceUrl = await this.backgroundServiceUrl();
    } catch {}
    const stopChat = "Stop chat server";
    const stopBoth = "Stop chat + background service";
    const buttons = serviceUrl ? [stopChat, stopBoth] : [stopChat];
    const detail = serviceUrl
      ? `The chat will disconnect until you restart it. The OpenCode background service (${serviceUrl}, used by terminal commands like \`opencode mcp list\`) is also running, with its own MCP servers.`
      : "The chat will disconnect until you restart it.";
    const choice = await vscode.window.showWarningMessage(
      "Stop the OpenCode server?",
      { modal: true, detail },
      ...buttons
    );
    if (choice !== stopChat && choice !== stopBoth) return;
    this.lifecycleEpoch += 1;
    this.reconcileText = null;
    this.synced = null;
    this.output.appendLine("[server] stop requested");
    this.events?.stop();
    this.events = null;
    if (this.permissionTimer) {
      clearInterval(this.permissionTimer);
      this.permissionTimer = null;
    }
    this.server.stop();
    this.ready = null;
    this.readyView = null;
    this.serverStopped = true;
    this.running = false;
    this.webUrl = "";
    this.webSentUrl = "";
    this.queue = [];
    this.post("running", { value: false });
    this.post("queue", { items: [] });
    this.post("permission", { items: [] });
    this.post("mcpState", { total: 0, connected: 0 });
    this.post("serverStopped", {});
    this.postStatus("stopped", "server stopped");
    if (choice === stopBoth) {
      const command = String(config().get("server.command") || "opencode");
      const result = await runCommand(command, ["service", "stop"], 15000);
      this.output.appendLine(
        `[server] background service stop: exit ${result.code} ${result.output.trim()}`
      );
      if (result.code !== 0) {
        vscode.window.showWarningMessage(
          "OpenCode: could not stop the background service. Try `opencode service stop` in a terminal."
        );
      }
    }
  }
}

function activate(context) {
  const output = vscode.window.createOutputChannel("OpenCode Chat");
  const server = new ServerManager(context, output);
  const provider = new ChatProvider(context, server, output);

  server.onExit = () => {
    provider.postStatus("error", "Server OpenCode terminato.");
  };

  context.subscriptions.push(
    output,
    vscode.window.registerWebviewViewProvider(VIEW_ID, provider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.commands.registerCommand("opencodeChat.open", () =>
      provider.reveal().catch((error) => {
        vscode.window.showErrorMessage("OpenCode: " + error.message);
      })
    ),
    vscode.commands.registerCommand("opencodeChat.newSession", () =>
      provider.onMessage({ type: "newSession" }).catch((error) => {
        vscode.window.showErrorMessage("OpenCode: " + error.message);
      })
    ),
    vscode.commands.registerCommand("opencodeChat.addSelection", () =>
      provider.addSelection().catch((error) => {
        vscode.window.showErrorMessage("OpenCode: " + error.message);
      })
    ),
    vscode.commands.registerCommand("opencodeChat.mcpToggle", () =>
      provider.mcpPick().catch((error) => {
        vscode.window.showErrorMessage("OpenCode: " + error.message);
      })
    ),
    vscode.commands.registerCommand("opencodeChat.mcpOff", () =>
      provider.mcpAll("disconnect").catch((error) => {
        vscode.window.showErrorMessage("OpenCode: " + error.message);
      })
    ),
    vscode.commands.registerCommand("opencodeChat.mcpOn", () =>
      provider.mcpAll("connect").catch((error) => {
        vscode.window.showErrorMessage("OpenCode: " + error.message);
      })
    ),
    vscode.commands.registerCommand("opencodeChat.mcpStatus", () =>
      provider.mcpStatus().catch((error) => {
        vscode.window.showErrorMessage("OpenCode: " + error.message);
      })
    ),
    vscode.commands.registerCommand("opencodeChat.stopServer", () =>
      provider.stopServer().catch((error) => {
        vscode.window.showErrorMessage("OpenCode: " + error.message);
      })
    ),
    vscode.commands.registerCommand("opencodeChat.stop", () =>
      provider.onMessage({ type: "stop" }).catch((error) => {
        vscode.window.showErrorMessage("OpenCode: " + error.message);
      })
    ),
    vscode.commands.registerCommand("opencodeChat.restartServer", () =>
      provider.restart().catch((error) => {
        vscode.window.showErrorMessage("OpenCode: " + error.message);
      })
    ),
    vscode.commands.registerCommand("opencodeChat.openInTab", () =>
      provider.openInTab().catch((error) => {
        vscode.window.showErrorMessage("OpenCode: " + error.message);
      })
    ),
    vscode.workspace.onDidChangeConfiguration((event) => {
      const passwordChanged = event.affectsConfiguration(
        "opencodeChat.server.password"
      );
      const remoteConfigured = Boolean(
        String(config().get("server.url") || "").trim()
      );
      if (
        event.affectsConfiguration("opencodeChat.server.url") ||
        event.affectsConfiguration("opencodeChat.server.command") ||
        (passwordChanged && remoteConfigured)
      ) {
        // A new server (e.g. a pinned 2.5.1) may allow the web UI again.
        provider.resetServerConnection();
        return;
      }
      if (
        event.affectsConfiguration("opencodeChat.ui") ||
        event.affectsConfiguration("opencodeChat.webOnNewServers")
      ) {
        // A new server (e.g. a pinned 2.5.1) may allow the web UI again.
        provider.forcedNative = false;
        provider.webUrl = "";
        provider.webSentUrl = "";
        provider.lifecycleEpoch += 1;
        provider.ready = null;
        provider.resetView();
        return;
      }
      if (
        event.affectsConfiguration("opencodeChat.theme") ||
        event.affectsConfiguration("opencodeChat.fontFamily") ||
        event.affectsConfiguration("opencodeChat.fontSize") ||
        event.affectsConfiguration("opencodeChat.delivery")
      ) {
        provider.postAppearance();
      }
    }),
    {
      dispose() {
        provider.events?.stop();
        if (provider.permissionTimer) clearInterval(provider.permissionTimer);
        server.stop();
      },
    }
  );
}

function deactivate() {}

module.exports = { activate, deactivate, loadSecrets };
