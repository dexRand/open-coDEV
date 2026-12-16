"use strict";

const vscode = acquireVsCodeApi();

const frame = document.getElementById("frame");
const dot = document.getElementById("dot");
const statusEl = document.getElementById("status");
const reloadBtn = document.getElementById("reload");
const tabBtn = document.getElementById("tab");
const mcpBtn = document.getElementById("mcp");
const serverBtn = document.getElementById("server");
const stoppedEl = document.getElementById("stopped");

function setStatus(state, detail) {
  dot.className = "dot " + (state || "");
  statusEl.textContent = detail || "";
}

function renderMcp(data) {
  const total = Number(data.total || 0);
  const connected = Number(data.connected || 0);
  const on = connected > 0;
  mcpBtn.textContent = on ? "MCP: on" : "MCP: off";
  mcpBtn.classList.toggle("on", on);
  mcpBtn.classList.toggle("off", !on);
  mcpBtn.title = on
    ? `Stop ${connected}/${total} connected MCPs`
    : `Start configured MCPs (${total})`;
}

window.addEventListener("message", (event) => {
  const data = event.data || {};
  if (data.type === "webUrl" && data.url) {
    stoppedEl.hidden = true;
    frame.hidden = false;
    mcpBtn.disabled = false;
    serverBtn.disabled = false;
    setStatus("starting", "loading UI…");
    frame.src = data.url;
  } else if (data.type === "serverStopped") {
    stoppedEl.hidden = false;
    frame.hidden = true;
    frame.removeAttribute("src");
    mcpBtn.disabled = true;
    serverBtn.disabled = true;
    renderMcp({ total: 0, connected: 0 });
    setStatus("stopped", "server stopped");
  } else if (data.type === "status") {
    setStatus(data.state, data.detail);
  } else if (data.type === "mcpState") {
    renderMcp(data);
  }
});

frame.addEventListener("load", () => {
  setStatus("connected", "OpenCode");
});

reloadBtn.addEventListener("click", () => {
  stoppedEl.hidden = true;
  frame.hidden = false;
  serverBtn.disabled = false;
  setStatus("starting", "reloading…");
  vscode.postMessage({ type: "reloadWeb" });
});

serverBtn.addEventListener("click", () => {
  serverBtn.disabled = true;
  vscode.postMessage({ type: "stopServer" });
  setTimeout(() => {
    if (stoppedEl.hidden) serverBtn.disabled = false;
  }, 1500);
});

mcpBtn.addEventListener("click", () => {
  mcpBtn.disabled = true;
  vscode.postMessage({ type: "mcpToggle" });
  setTimeout(() => {
    mcpBtn.disabled = false;
  }, 1500);
});

tabBtn.addEventListener("click", () => {
  vscode.postMessage({ type: "openInTab" });
});

setStatus("starting", "starting server…");
vscode.postMessage({ type: "ready" });
