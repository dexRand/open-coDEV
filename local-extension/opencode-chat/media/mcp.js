"use strict";

/*
 * MCP picker shared by the web and native chat views: the header button shows
 * "MCP connected/total" and opens a panel with one switch per MCP server.
 * The extension owns the state; this file only renders it and posts:
 *   { type: "mcpRefresh" }            panel opened
 *   { type: "mcpSet", name, on }      one switch flipped
 *   { type: "mcpAll", action }        "connect" | "disconnect"
 */
(function () {
  const STATUS_LABEL = {
    connected: "connected",
    disabled: "off",
    failed: "error",
    pending: "starting…",
    needs_auth: "needs login",
  };

  function create({ button, vscode }) {
    const panel = document.createElement("div");
    panel.className = "mcp-panel";
    panel.hidden = true;
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "MCP servers");
    document.body.appendChild(panel);

    let rows = [];
    let busy = new Set();
    let loading = false;

    function place() {
      const rect = button.getBoundingClientRect();
      panel.style.top = Math.round(rect.bottom + 4) + "px";
      panel.style.right = Math.max(4, Math.round(window.innerWidth - rect.right)) + "px";
    }

    function open() {
      place();
      panel.hidden = false;
      button.setAttribute("aria-expanded", "true");
      loading = true;
      draw();
      vscode.postMessage({ type: "mcpRefresh" });
    }

    function close() {
      panel.hidden = true;
      button.setAttribute("aria-expanded", "false");
    }

    function row(item) {
      const name = String(item.name || "");
      const status = String(item.status || "");
      const on = status === "connected";
      const line = document.createElement("label");
      line.className = "mcp-row";
      line.title = item.error ? `${name}: ${item.error}` : name;

      const toggle = document.createElement("input");
      toggle.type = "checkbox";
      toggle.setAttribute("role", "switch");
      toggle.className = "mcp-switch";
      toggle.checked = on;
      toggle.disabled = busy.has(name);
      toggle.addEventListener("change", () => {
        busy.add(name);
        draw();
        vscode.postMessage({ type: "mcpSet", name, on: toggle.checked });
      });

      const label = document.createElement("span");
      label.className = "mcp-name";
      label.textContent = name;

      const state = document.createElement("span");
      state.className = "mcp-state " + (status || "unknown");
      state.textContent = busy.has(name) ? "…" : STATUS_LABEL[status] || status || "?";

      line.append(toggle, label, state);
      return line;
    }

    function draw() {
      panel.replaceChildren();
      const head = document.createElement("div");
      head.className = "mcp-head";
      head.textContent = "MCP servers";
      panel.appendChild(head);

      if (loading && !rows.length) {
        const empty = document.createElement("div");
        empty.className = "mcp-empty";
        empty.textContent = "loading…";
        panel.appendChild(empty);
        return;
      }
      if (!rows.length) {
        const empty = document.createElement("div");
        empty.className = "mcp-empty";
        empty.textContent = "No MCP configured. Add them from the open-coDEV Shop.";
        panel.appendChild(empty);
        return;
      }
      for (const item of rows) panel.appendChild(row(item));

      const actions = document.createElement("div");
      actions.className = "mcp-actions";
      for (const [action, text] of [
        ["connect", "All on"],
        ["disconnect", "All off"],
      ]) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.textContent = text;
        btn.disabled = busy.size > 0;
        btn.addEventListener("click", () => {
          for (const item of rows) busy.add(String(item.name || ""));
          draw();
          vscode.postMessage({ type: "mcpAll", action });
        });
        actions.appendChild(btn);
      }
      panel.appendChild(actions);
    }

    function render(data) {
      rows = Array.isArray(data.rows) ? data.rows : [];
      busy = new Set();
      loading = false;
      const total = Number(data.total ?? rows.length);
      const connected = Number(
        data.connected ?? rows.filter((item) => item.status === "connected").length
      );
      button.textContent = `MCP ${connected}/${total}`;
      button.classList.toggle("on", connected > 0);
      button.classList.toggle("off", connected === 0);
      button.title = total
        ? `${connected} of ${total} MCP servers connected — click to choose`
        : "No MCP configured";
      if (!panel.hidden) draw();
    }

    button.setAttribute("aria-haspopup", "dialog");
    button.setAttribute("aria-expanded", "false");
    button.addEventListener("click", (event) => {
      event.stopPropagation();
      if (panel.hidden) open();
      else close();
    });
    document.addEventListener("click", (event) => {
      if (!panel.hidden && !panel.contains(event.target)) close();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !panel.hidden) {
        close();
        button.focus();
      }
    });
    window.addEventListener("resize", () => {
      if (!panel.hidden) place();
    });
    // The web view is mostly an iframe: clicks there never reach this
    // document, so close the panel when focus moves into it.
    window.addEventListener("blur", () => {
      if (!panel.hidden) close();
    });

    return {
      render,
      close,
      setDisabled(value) {
        button.disabled = Boolean(value);
        if (value) close();
      },
    };
  }

  window.OcMcp = { create };
})();
