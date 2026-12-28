"use strict";

const vscode = acquireVsCodeApi();

const messagesEl = document.getElementById("messages");
const permissionsEl = document.getElementById("permissions");
const queueEl = document.getElementById("queue");
const input = document.getElementById("input");
const sendBtn = document.getElementById("send");
const stopBtn = document.getElementById("stop");
const newBtn = document.getElementById("new");
const retryBtn = document.getElementById("retry");
const mcpBtn = document.getElementById("mcp");
const serverBtn = document.getElementById("server");
const deliveryEl = document.getElementById("delivery");
const dot = document.getElementById("dot");
const statusEl = document.getElementById("status");

let messages = [];
let queue = [];
let permissions = [];
let running = false;
let autoScroll = true;
let deliveryTouched = false;
let serverStopped = false;
let restoredEntries = [];
let restoredText = "";
let restoredOrdinal = 0;

const nodes = new Map();
const tools = new Map();
const localLinks = new Map();
let localBubbleSeq = 0;

function nearBottom() {
  return messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 40;
}

function scroll(force) {
  if (force || autoScroll) {
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }
}

function fmtNumber(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "";
  if (value >= 1000) return (value / 1000).toFixed(1) + "k";
  return String(value);
}

function formatMeta(tokens, cost) {
  const parts = [];
  const info = tokens || {};
  if (info.input != null) parts.push(fmtNumber(info.input) + " in");
  if (info.output != null) parts.push(fmtNumber(info.output) + " out");
  if (typeof cost === "number") parts.push("$" + cost.toFixed(6));
  return parts.join(" · ");
}

function makeMessageNode(id, role) {
  const root = document.createElement("article");
  root.className = "msg " + (role === "user" ? "user" : "assistant");
  root.dataset.id = id;

  const roleEl = document.createElement("div");
  roleEl.className = "role";
  roleEl.textContent = role === "user" ? "you" : "opencode";

  const textEl = document.createElement("div");
  textEl.className = "text";

  const toolsEl = document.createElement("div");
  toolsEl.className = "tools";

  const metaEl = document.createElement("div");
  metaEl.className = "meta";

  root.appendChild(roleEl);
  root.appendChild(textEl);
  root.appendChild(toolsEl);
  root.appendChild(metaEl);
  messagesEl.appendChild(root);
  return { root, roleEl, textEl, toolsEl, metaEl };
}

function removeMessage(id) {
  const key = String(id || "");
  if (!key) return;
  const node = nodes.get(key);
  if (node && node.root) {
    if (typeof node.root.remove === "function") node.root.remove();
    else if (node.root.parentNode) node.root.parentNode.removeChild(node.root);
  }
  nodes.delete(key);
  localLinks.delete(key);
  messages = messages.filter((item) => item.id !== key);
}

function moveMessageToEnd(id) {
  const key = String(id || "");
  const index = messages.findIndex((item) => item.id === key);
  if (index >= 0) {
    const [entry] = messages.splice(index, 1);
    messages.push(entry);
  }
  const node = nodes.get(key);
  if (node && node.root) {
    messagesEl.appendChild(node.root);
    scroll();
  }
}

function ensureMessage(id, role) {
  const key = String(id || "assistant");
  let msg = messages.find((item) => item.id === key);
  if (!msg) {
    msg = { id: key, role: role || "assistant", text: "", tools: new Map(), meta: "" };
    messages.push(msg);
  }
  let node = nodes.get(key);
  if (!node) {
    node = makeMessageNode(key, msg.role);
    nodes.set(key, node);
  }
  return { msg, node };
}

function renderMessage(msg) {
  const { node } = ensureMessage(msg.id, msg.role);
  node.root.className = "msg " + (msg.role === "user" ? "user" : "assistant");
  node.textEl.textContent = msg.text || "";
}

function setMessageText(id, text) {
  const { msg, node } = ensureMessage(id, "assistant");
  msg.text = text;
  node.textEl.textContent = text;
  scroll();
}

function appendDelta(id, delta) {
  const { msg, node } = ensureMessage(id, "assistant");
  msg.text += delta;
  node.textEl.textContent = msg.text;
  scroll();
}

function setMeta(id, meta) {
  const { msg, node } = ensureMessage(id, "assistant");
  msg.meta = meta;
  node.metaEl.textContent = meta;
}

function toolKey(messageID, toolID) {
  return String(messageID || "assistant") + "|" + String(toolID || "");
}

function ensureTool(messageID, toolID, name) {
  const { msg, node } = ensureMessage(messageID, "assistant");
  const key = toolKey(messageID, toolID);
  let entry = tools.get(key);
  if (entry) return entry;

  const details = document.createElement("details");
  details.className = "tool";
  const summary = document.createElement("summary");
  summary.textContent = name || "tool";
  const inputPre = document.createElement("pre");
  const outputPre = document.createElement("pre");
  details.appendChild(summary);
  details.appendChild(inputPre);
  details.appendChild(outputPre);
  node.toolsEl.appendChild(details);

  entry = { details, summary, inputPre, outputPre, name: name || "tool", input: "", output: "", ok: null };
  tools.set(key, entry);
  msg.tools.set(String(toolID || ""), entry);
  scroll();
  return entry;
}

function pretty(value) {
  const text = String(value || "");
  if (!text) return "";
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

function toolStart(messageID, toolID, name) {
  ensureTool(messageID, toolID, name);
}

function toolInput(messageID, toolID, text) {
  const entry = ensureTool(messageID, toolID, "tool");
  entry.input = pretty(text);
  entry.inputPre.textContent = entry.input;
}

function toolEnd(messageID, toolID, ok, text) {
  const entry = ensureTool(messageID, toolID, "tool");
  entry.ok = ok;
  entry.output = String(text || "");
  entry.outputPre.textContent = entry.output;
  entry.summary.textContent = (ok ? "✓ " : "✗ ") + entry.name;
  if (!ok) entry.details.open = true;
  scroll();
}

function clearMessages() {
  messages = [];
  nodes.clear();
  tools.clear();
  localLinks.clear();
  messagesEl.textContent = "";
}

function addSystem(text) {
  const el = document.createElement("div");
  el.className = "system";
  el.textContent = text;
  messagesEl.appendChild(el);
  scroll();
}

function renderQueue() {
  queueEl.textContent = "";
  queueEl.hidden = queue.length === 0;
  if (queue.length === 0) return;

  const title = document.createElement("div");
  title.className = "queue-title";
  title.textContent = "Queued · " + queue.length;
  queueEl.appendChild(title);

  for (const item of queue) {
    const row = document.createElement("div");
    row.className = "queue-item";

    const badge = document.createElement("span");
    badge.className = "delivery";
    badge.textContent = item.delivery === "steer" ? "steer" : "queue";

    const text = document.createElement("span");
    text.className = "qtext";
    text.textContent = item.text || "(message)";

    const remove = document.createElement("button");
    remove.type = "button";
    remove.title = "Remove from queue";
    remove.textContent = "×";
    remove.addEventListener("click", () => {
      vscode.postMessage({ type: "cancelQueue", id: item.id });
    });

    row.appendChild(badge);
    row.appendChild(text);
    row.appendChild(remove);
    queueEl.appendChild(row);
  }
}

function renderPermissions() {
  permissionsEl.textContent = "";
  permissionsEl.hidden = permissions.length === 0;
  if (permissions.length === 0) return;

  for (const item of permissions) {
    const box = document.createElement("div");
    box.className = "permission";

    const title = document.createElement("div");
    title.className = "permission-title";
    title.textContent = "Permission required";

    const detail = document.createElement("div");
    detail.className = "permission-detail";
    detail.textContent = [item.action, item.resources].filter(Boolean).join(" · ");

    const actions = document.createElement("div");
    actions.className = "permission-actions";
    for (const [decision, label] of [
      ["once", "Allow once"],
      ["always", "Always"],
      ["reject", "Deny"],
    ]) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.addEventListener("click", () => {
        vscode.postMessage({
          type: "permissionReply",
          id: item.id,
          decision,
        });
        permissions = permissions.filter((entry) => entry.id !== item.id);
        renderPermissions();
      });
      actions.appendChild(button);
    }

    box.appendChild(title);
    box.appendChild(detail);
    box.appendChild(actions);
    permissionsEl.appendChild(box);
  }
}

function setStatus(state, detail) {
  dot.className = "dot " + (state || "");
  if (state === "connected") {
    serverStopped = false;
    statusEl.textContent = detail || "connected";
    retryBtn.hidden = true;
    mcp.setDisabled(false);
    serverBtn.disabled = false;
  } else if (state === "starting") {
    statusEl.textContent = detail || "starting server…";
    retryBtn.hidden = true;
  } else if (state === "error") {
    statusEl.textContent = detail || "error";
    retryBtn.hidden = false;
  } else if (state === "stopped") {
    serverStopped = true;
    statusEl.textContent = detail || "server stopped";
    retryBtn.hidden = false;
    mcp.setDisabled(true);
    serverBtn.disabled = true;
  } else {
    statusEl.textContent = detail || state || "";
  }
}

const mcp = window.OcMcp.create({ button: mcpBtn, vscode });

function setRunning(value) {
  running = Boolean(value);
  stopBtn.hidden = !running;
  sendBtn.textContent = running ? (deliveryEl.value === "steer" ? "Steer" : "Queue") : "Send";
}

function applyAppearance(data) {
  document.body.dataset.theme = data.theme || "auto";
  if (data.fontFamily) {
    document.documentElement.style.setProperty("--chat-font", data.fontFamily);
  } else {
    document.documentElement.style.removeProperty("--chat-font");
  }
  const size = Number(data.fontSize);
  if (Number.isFinite(size) && size > 0) {
    document.documentElement.style.setProperty("--chat-font-size", size + "px");
  }
  if (!deliveryTouched && data.delivery) {
    deliveryEl.value = data.delivery === "steer" ? "steer" : "queue";
    setRunning(running);
  }
}

function resizeInput() {
  input.style.height = "auto";
  input.style.height = Math.min(input.scrollHeight, 160) + "px";
}

function join(a, b) {
  return String(a).replace(/\n+$/, "") + "\n\n" + String(b);
}

function focusInputAtEnd() {
  if (typeof input.setSelectionRange === "function") {
    const end = input.value.length;
    input.setSelectionRange(end, end);
  }
  resizeInput();
  input.focus();
}

function sortRestored(a, b) {
  if (a.seq !== null && b.seq !== null) {
    return a.seq - b.seq || a.order - b.order;
  }
  if (a.seq !== null) return -1;
  if (b.seq !== null) return 1;
  return a.order - b.order;
}

function rebuildRestoredText() {
  let text = "";
  for (const entry of restoredEntries) {
    text = text ? join(text, entry.text) : entry.text;
  }
  return text;
}

function restoreDraft(seq, text) {
  const current = input.value;
  let userText;
  if (restoredText && current === restoredText) {
    userText = "";
  } else if (restoredText && current.startsWith(restoredText + "\n\n")) {
    userText = current.slice(restoredText.length + 2);
  } else {
    if (restoredText) {
      restoredEntries = [];
      restoredText = "";
    }
    userText = current;
  }
  if (userText.trim() === "") userText = "";
  const hasSeq = typeof seq === "number" && Number.isFinite(seq);
  restoredOrdinal += 1;
  restoredEntries.push({
    seq: hasSeq ? seq : null,
    order: restoredOrdinal,
    text: String(text),
  });
  restoredEntries.sort(sortRestored);
  restoredText = rebuildRestoredText();
  input.value = userText ? join(restoredText, userText) : restoredText;
  focusInputAtEnd();
}

function send() {
  const text = input.value.trim();
  if (!text) return;
  vscode.postMessage({
    type: "send",
    text,
    delivery: deliveryEl.value === "steer" ? "steer" : "queue",
  });
  input.value = "";
  restoredEntries = [];
  restoredText = "";
  restoredOrdinal = 0;
  resizeInput();
  scroll(true);
}

window.addEventListener("message", (event) => {
  const data = event.data || {};
  switch (data.type) {
    case "history": {
      clearMessages();
      for (const msg of data.messages || []) {
        if (msg.role === "system") {
          addSystem(msg.text || "");
          continue;
        }
        ensureMessage(msg.id, msg.role);
        const entry = messages.find((item) => item.id === String(msg.id));
        if (entry) {
          entry.text = msg.text || "";
          entry.role = msg.role || "assistant";
          renderMessage(entry);
          if (entry.role !== "user") {
            for (const tool of msg.tools || []) {
              const toolID = String(tool.id == null ? "" : tool.id);
              ensureTool(msg.id, toolID, tool.name);
              toolInput(msg.id, toolID, tool.input);
              if (tool.ok === true || tool.ok === false) {
                toolEnd(msg.id, toolID, tool.ok, tool.text);
              }
            }
            const meta = formatMeta(msg.tokens, msg.cost);
            if (meta) setMeta(msg.id, meta);
          }
        }
      }
      scroll(true);
      break;
    }
    case "userMessageLinked": {
      const localID = String(data.id || "");
      const inboxID = String(data.inboxID || "");
      if (localID && inboxID) localLinks.set(localID, inboxID);
      break;
    }
    case "queueDelivered": {
      const inboxID = String(data.id || "");
      const queued = queue.find((item) => item.id === inboxID);
      const queueText = queued ? String(queued.text || "") : "";
      const text = String(data.text || queueText || "");
      queue = queue.filter((item) => item.id !== inboxID);
      renderQueue();
      let target = messages.find((item) => item.id === inboxID && item.role === "user");
      if (!target) {
        for (const [localID, linkedInbox] of localLinks) {
          if (linkedInbox !== inboxID) continue;
          target = messages.find((item) => item.id === localID && item.role === "user");
          if (target) break;
        }
      }
      if (!target && text) {
        for (let i = messages.length - 1; i >= 0; i -= 1) {
          const item = messages[i];
          if (
            item.role === "user" &&
            String(item.id).startsWith("local-") &&
            !localLinks.has(item.id) &&
            item.text === text
          ) {
            target = item;
            break;
          }
        }
      }
      if (target) {
        if (inboxID && String(target.id).startsWith("local-") && !localLinks.has(target.id)) {
          localLinks.set(target.id, inboxID);
        }
        ensureMessage(target.id, "user");
        moveMessageToEnd(target.id);
      } else if (text) {
        const newID = inboxID || `local-${Date.now()}-${++localBubbleSeq}`;
        ensureMessage(newID, "user");
        const entry = messages.find((item) => item.id === newID);
        if (entry) {
          entry.role = "user";
          entry.text = text;
          renderMessage(entry);
        }
        scroll(true);
      }
      break;
    }
    case "queueCancelled": {
      const inboxID = String(data.id || "");
      if (!inboxID) break;
      if (!queue.some((item) => item.id === inboxID)) break;
      queue = queue.filter((item) => item.id !== inboxID);
      renderQueue();
      const targets = new Set();
      if (messages.some((item) => item.id === inboxID && item.role === "user")) {
        targets.add(inboxID);
      }
      for (const [localID, linkedInbox] of localLinks) {
        if (linkedInbox !== inboxID) continue;
        if (messages.some((item) => item.id === localID && item.role === "user")) {
          targets.add(localID);
        }
      }
      for (const id of targets) removeMessage(id);
      break;
    }
    case "userMessage":
      if (data.message) {
        ensureMessage(data.message.id, "user");
        const entry = messages.find((item) => item.id === String(data.message.id));
        if (entry) {
          entry.text = data.message.text || "";
          renderMessage(entry);
        }
        scroll(true);
      }
      break;
    case "assistantStart":
      ensureMessage(data.id || "assistant", "assistant");
      break;
    case "delta":
      appendDelta(data.id || "assistant", String(data.text || ""));
      break;
    case "assistantEnd":
      setMessageText(data.id || "assistant", String(data.text || ""));
      break;
    case "stepInfo": {
      const meta = formatMeta(data.tokens, data.cost);
      if (meta) setMeta(data.id || "assistant", meta);
      break;
    }
    case "toolStart":
      toolStart(data.messageID, data.id, data.name);
      break;
    case "toolInput":
      toolInput(data.messageID, data.id, data.text);
      break;
    case "toolEnd":
      toolEnd(data.messageID, data.id, data.ok, data.text);
      break;
    case "queue":
      queue = Array.isArray(data.items) ? data.items : [];
      renderQueue();
      break;
    case "queueAdd":
      if (data.item && data.item.id && !queue.some((item) => item.id === data.item.id)) {
        queue.push(data.item);
        renderQueue();
      }
      break;
    case "queueRemove":
      queue = queue.filter((item) => item.id !== String(data.id || ""));
      renderQueue();
      break;
    case "running":
      setRunning(data.value);
      break;
    case "status":
      setStatus(data.state, data.detail);
      break;
    case "mcpState":
      mcp.render(data);
      break;
    case "serverStopped":
      addSystem("OpenCode server stopped. Use ↻ to restart it.");
      setStatus("stopped", "server stopped");
      break;
    case "error":
      addSystem("Error: " + (data.message || "unknown"));
      break;
    case "appearance":
      applyAppearance(data);
      break;
    case "prefill": {
      const block = String(data.text || "");
      input.value = input.value.trim() === "" ? block : join(input.value, block);
      focusInputAtEnd();
      break;
    }
    case "sendFailed":
      removeMessage(data.id);
      restoreDraft(data.seq, String(data.text || ""));
      break;
    case "permission":
      permissions = Array.isArray(data.items) ? data.items : [];
      renderPermissions();
      break;
    default:
      break;
  }
});

messagesEl.addEventListener("scroll", () => {
  autoScroll = nearBottom();
});

input.addEventListener("input", resizeInput);
input.addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  if (event.shiftKey || event.altKey) return;
  if (event.isComposing) return;
  event.preventDefault();
  send();
});

sendBtn.addEventListener("click", send);
stopBtn.addEventListener("click", () => vscode.postMessage({ type: "stop" }));
newBtn.addEventListener("click", () => {
  clearMessages();
  queue = [];
  permissions = [];
  renderQueue();
  renderPermissions();
  vscode.postMessage({ type: "newSession" });
});
serverBtn.addEventListener("click", () => {
  serverBtn.disabled = true;
  vscode.postMessage({ type: "stopServer" });
  setTimeout(() => {
    if (!serverStopped) serverBtn.disabled = false;
  }, 1500);
});
retryBtn.addEventListener("click", () => {
  serverStopped = false;
  serverBtn.disabled = false;
  vscode.postMessage({ type: "retry" });
});
deliveryEl.addEventListener("change", () => {
  deliveryTouched = true;
  setRunning(running);
});

setStatus("starting", "connecting…");
resizeInput();
vscode.postMessage({ type: "ready" });
