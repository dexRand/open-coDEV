const vscode = acquireVsCodeApi();

const state = {
  tab: 'languages',
  query: '',
  data: null,
  error: null,
  loading: true,
  busy: null,
  updatingSelf: false,
  update: null,
  notice: null,
  repo: null,
  channel: '',
};

const content = document.getElementById('content');
const search = document.getElementById('search');
const refresh = document.getElementById('refresh');
const updateSelf = document.getElementById('update-self');
const channel = document.getElementById('channel');
const tabs = document.getElementById('tabs');

function itemsFor(tab) {
  if (!state.data) {
    return [];
  }
  if (tab === 'languages') {
    return state.data.languages.languages || [];
  }
  if (tab === 'mcp') {
    return state.data.mcp.servers || [];
  }
  return state.data.skills.skills || [];
}

function countFor(tab) {
  return itemsFor(tab).length;
}

function matches(item) {
  if (!state.query) {
    return true;
  }
  const haystack = [item.id, item.name, item.description, item.type, item.kind, item.origin, item.imported && 'imported']
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return haystack.includes(state.query);
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function shortCommit(value) {
  return String(value || '').replace(/^(sha256:)?(.{0,12}).*$/, '$1$2');
}

function badge(text, primary) {
  return element('span', primary ? 'badge primary' : 'badge', text);
}

function statusBadge(item, tab) {
  if (tab === 'mcp') {
    const labels = {
      connected: 'Connected',
      disabled: 'Disabled',
      available: 'Available',
      configured: 'Configured',
      error: 'Error',
      needs_auth: 'Sign-in needed',
    };
    const state = item.state || 'available';
    return element('span', `status ${state}`, labels[state] || state);
  }
  const labels = {
    installed: 'Installed',
    partial: 'Partial',
    missing: 'Not installed',
    external: 'External opt-in',
  };
  return element('span', `status ${item.status}`, labels[item.status] || item.status);
}

function actionButton(label, action, id, primary, disabled, extra) {
  const button = element('button', primary ? 'action primary' : 'action', label);
  button.type = 'button';
  button.dataset.action = action;
  button.dataset.id = id;
  button.disabled = disabled;
  if (extra) {
    for (const [key, value] of Object.entries(extra)) {
      button.dataset[key] = value;
    }
  }
  return button;
}

function card(item, tab) {
  const node = element('article', 'card');
  const header = element('div', 'card-header');
  header.appendChild(element('h2', '', item.name || item.id));
  if (tab === 'languages' || tab === 'mcp' || tab === 'skills') {
    header.appendChild(statusBadge(item, tab));
  }
  node.appendChild(header);

  if (item.description) {
    node.appendChild(element('p', '', item.description));
  }

  const badges = element('div', 'badges');
  if (item.default) {
    badges.appendChild(badge('default', true));
  }
  if (tab === 'languages') {
    badges.appendChild(badge(`${(item.extensions || []).length} extensions`));
    if (item.template) {
      badges.appendChild(badge('template'));
    }
  } else if (tab === 'mcp') {
    if (item.imported) {
      badges.appendChild(badge('imported', true));
    }
    badges.appendChild(badge(item.type || 'local'));
    for (const requirement of (item.requires || []).slice(0, 3)) {
      badges.appendChild(badge(requirement));
    }
  } else {
    if (item.imported) {
      badges.appendChild(badge('imported', true));
    }
    badges.appendChild(badge(item.kind || 'skill'));
    if (item.origin) {
      badges.appendChild(badge(item.origin));
    }
  }
  node.appendChild(badges);

  const meta = [];
  if (tab === 'languages') {
    if ((item.missingExtensions || []).length) {
      meta.push(`Missing: ${item.missingExtensions.join(', ')}`);
    }
    if ((item.settingsMissing || []).length) {
      meta.push(`Settings: ${item.settingsMissing.length} missing`);
    }
    if ((item.snippetsMissing || []).length) {
      meta.push(`Snippets: ${item.snippetsMissing.length} missing`);
    }
    if ((item.toolsMissing || []).length) {
      meta.push(`Missing tools: ${item.toolsMissing.join(', ')}. Install with: ${item.toolsHint}`);
    }
    if (!item.repo) {
      meta.push('Repository not found: set openCodev.repoPath.');
    }
    if (item.checkError) {
      meta.push(`Status error: ${item.checkError}`);
    }
  } else if (tab === 'mcp') {
    if ((item.missing || []).length) {
      meta.push(`Missing: ${item.missing.join(', ')}`);
    }
    const reason = (item.disabledReason || []).filter(
      (value) => !(item.missing || []).includes(value)
    );
    if (reason.length) {
      meta.push(`Disabled: ${reason.join(', ')}`);
    }
    if ((item.secrets || []).length) {
      meta.push(`Secrets: ${item.secrets.join(', ')}`);
    }
    if (item.note) {
      meta.push(item.note);
    }
    if (item.id === 'proxmox' && item.setup) {
      meta.push(
        item.setup.configured
          ? `Proxmox config: ${item.setup.host} · ${item.setup.user}`
          : `Proxmox config missing: ${(item.setup.missing || []).join(', ')}`
      );
    }
    if (item.settings && item.settings.browser) {
      meta.push(`Browser: ${item.settings.browser}`);
    }
    if (item.settings && item.settings.folders) {
      meta.push(`Extra folders: ${item.settings.folders.split(':').join(', ')}`);
    }
    if (item.serverError) {
      meta.push(`Failed: ${item.serverError}`);
    }
    if (item.runtimeError) {
      meta.push(`Status unavailable: ${item.runtimeError}`);
    }
    if (!item.repo) {
      meta.push('Repository not found: set openCodev.repoPath.');
    }
  } else {
    if (item.commit) {
      const content = item.commit.startsWith('sha256:');
      const pin = item.commit.replace('sha256:', '').slice(0, 12);
      meta.push(content ? `Content: ${pin}` : `Pinned: ${pin}`);
    }
    if (item.outdated) {
      meta.push(
        `Installed: ${shortCommit(item.installedCommit)} → Available: ${shortCommit(item.availableCommit)}`
      );
    }
    if (item.license) {
      meta.push(`License: ${item.license}`);
    }
    if (item.installedCount) {
      meta.push(`Installed: ${item.installedCount} skill(s)`);
    }
    if ((item.missingDirs || []).length) {
      meta.push(`Missing dirs: ${item.missingDirs.join(', ')}`);
    }
    if (item.autoinvoke === false) {
      meta.push('Auto-invoke: off');
    }
    if (item.note) {
      meta.push(item.note);
    }
    if (item.setupKeys) {
      meta.push(
        item.setupKeys.length
          ? `API keys: ${item.setupKeys.join(', ')}`
          : 'API keys: none'
      );
    }
    if (item.models && Object.keys(item.models).length) {
      meta.push(
        'Models: ' +
          Object.entries(item.models)
            .map(([name, model]) => `${name}=${model}`)
            .join(' · ')
      );
    }
    if (item.lockError) {
      meta.push(`Lock error: ${item.lockError}`);
    }
    if (!item.repo) {
      meta.push('Repository not found: set openCodev.repoPath.');
    }
  }
  if (meta.length) {
    node.appendChild(element('div', 'meta', meta.join(' · ')));
  }

  if (tab === 'languages' && item.repo) {
    const busy = state.busy && state.busy.id === item.id;
    const actions = element('div', 'actions');
    if (item.status !== 'installed') {
      actions.appendChild(
        actionButton(
          busy ? 'Working...' : item.status === 'missing' ? 'Install' : 'Repair',
          'install',
          item.id,
          true,
          busy
        )
      );
    }
    if (item.status !== 'missing') {
      actions.appendChild(actionButton('Remove', 'remove', item.id, false, busy));
    }
    if (item.canCreate) {
      actions.appendChild(actionButton('Create project', 'create', item.id, false, busy));
    }
    node.appendChild(actions);
  }

  if (tab === 'mcp' && item.repo) {
    const busy = state.busy && state.busy.id === item.id;
    const actions = element('div', 'actions');
    if (!item.configured) {
      actions.appendChild(
        actionButton(busy ? 'Working...' : 'Enable', 'enableMcp', item.id, true, busy)
      );
    } else {
      if (item.state === 'needs_auth') {
        actions.appendChild(actionButton('Sign in', 'signInMcp', item.id, true, busy));
      } else if (item.state !== 'connected') {
        actions.appendChild(
          actionButton(busy ? 'Working...' : 'Repair', 'enableMcp', item.id, true, busy)
        );
      }
      actions.appendChild(actionButton('Disable', 'disableMcp', item.id, false, busy));
    }
    for (const secret of item.secretActions || []) {
      actions.appendChild(
        actionButton(secret.label, 'setSecret', item.id, false, busy, {
          secret: secret.name,
        })
      );
    }
    if (item.imported || item.settings) {
      actions.appendChild(actionButton('Configure', 'configureMcp', item.id, false, busy));
    }
    if (item.imported) {
      actions.appendChild(actionButton('Forget', 'forgetMcp', item.id, false, busy));
    }
    if (item.id === 'proxmox') {
      actions.appendChild(
        actionButton('Setup Proxmox', 'setupProxmox', item.id, false, busy)
      );
    }
    if (item.id === 'kubernetes') {
      actions.appendChild(
        actionButton('Setup kubeconfig', 'setupKubernetes', item.id, false, busy)
      );
    }
    node.appendChild(actions);
  }

  if (tab === 'skills' && item.repo && item.managed) {
    const busy = state.busy && state.busy.id === item.id;
    const actions = element('div', 'actions');
    if (item.status !== 'installed') {
      actions.appendChild(
        actionButton(
          busy ? 'Working...' : item.status === 'missing' ? 'Install' : 'Repair',
          'installSkill',
          item.id,
          true,
          busy
        )
      );
    } else if (!item.imported && item.outdated) {
      actions.appendChild(
        actionButton(busy ? 'Working...' : 'Update', 'installSkill', item.id, true, busy)
      );
    }
    if (item.status !== 'missing') {
      actions.appendChild(actionButton('Remove', 'removeSkill', item.id, false, busy));
    }
    if (item.imported) {
      actions.appendChild(actionButton('Update', 'updateSkill', item.id, false, busy));
      if (item.status === 'missing') {
        actions.appendChild(actionButton('Forget', 'forgetSkill', item.id, false, busy));
      }
    }
    if (item.id === 'search-skills' && item.status !== 'missing') {
      actions.appendChild(
        actionButton('Setup keys', 'setupSearchSkills', item.id, false, busy)
      );
    }
    if (item.id === 'mechanus' && item.status !== 'missing') {
      actions.appendChild(
        actionButton('Setup models', 'setupMechanusModels', item.id, false, busy)
      );
    }
    node.appendChild(actions);
  }

  return node;
}

function noticeBox() {
  if (!state.notice) {
    return null;
  }
  const box = element('div', `notice ${state.notice.kind || 'info'}`);
  box.appendChild(element('span', '', state.notice.message));
  const dismiss = element('button', 'notice-close', '×');
  dismiss.type = 'button';
  dismiss.title = 'Dismiss';
  dismiss.addEventListener('click', () => {
    state.notice = null;
    render();
  });
  box.appendChild(dismiss);
  return box;
}

// Above the cards, so it is there also when the filter matches nothing.
function importBar(tab) {
  const box = element('div', 'import-bar');
  const action = tab === 'mcp' ? 'importMcp' : 'importSkill';
  const label = tab === 'mcp' ? 'Import MCP…' : 'Import skill…';
  const busy = Boolean(state.busy && state.busy.action === action);
  box.appendChild(actionButton(busy ? 'Working...' : label, action, '', false, busy));
  if (tab === 'mcp') {
    box.appendChild(actionButton('Open config', 'openMcpConfig', '', false, false));
  }
  const hint =
    tab === 'mcp'
      ? 'From a GitHub repo, the JSON of a README, a URL, or a command.'
      : 'From a GitHub repo, a git URL, or a local folder.';
  box.appendChild(element('span', 'meta', hint));
  return box;
}

function updateBox() {
  if (!state.update) {
    return null;
  }
  const box = element('section', 'update-box');
  box.appendChild(element('strong', '', 'Update available'));
  box.appendChild(element('p', 'subtitle', state.update.summary));
  const list = element('ul', '');
  for (const title of state.update.titles) {
    list.appendChild(element('li', '', title));
  }
  box.appendChild(list);
  return box;
}

function render() {
  if (updateSelf) {
    const count = state.update && state.update.count;
    updateSelf.disabled = state.updatingSelf;
    updateSelf.className = state.update ? 'text-button primary' : 'text-button';
    if (state.updatingSelf) {
      updateSelf.textContent = 'Working…';
    } else if (state.update) {
      const what = state.update.release || (count ? `(${count})` : '');
      updateSelf.textContent = `Update ${what}`.trim();
    } else {
      updateSelf.textContent = 'Check for updates';
    }
  }
  channel.hidden = !state.channel;
  channel.disabled = state.updatingSelf;
  channel.textContent = `Updates: ${state.channel}`;
  for (const tab of ['languages', 'mcp', 'skills']) {
    const count = document.querySelector(`[data-count="${tab}"]`);
    if (count) {
      count.textContent = String(countFor(tab));
    }
    const button = document.querySelector(`[data-tab="${tab}"]`);
    if (button) {
      button.setAttribute('aria-selected', String(tab === state.tab));
    }
  }

  content.replaceChildren();
  const update = updateBox();
  if (update) {
    content.appendChild(update);
  }
  const notice = noticeBox();
  if (notice) {
    content.appendChild(notice);
  }

  if (state.loading) {
    content.appendChild(element('div', 'empty', 'Loading catalogs...'));
    return;
  }
  if (state.error) {
    const box = element('div', 'empty error');
    box.appendChild(element('p', '', state.error));
    const retry = element('button', 'retry', 'Retry');
    retry.type = 'button';
    retry.addEventListener('click', () => {
      state.loading = true;
      state.error = null;
      render();
      vscode.postMessage({ type: 'refresh' });
    });
    box.appendChild(retry);
    content.appendChild(box);
    return;
  }

  if ((state.tab === 'skills' || state.tab === 'mcp') && state.repo) {
    content.appendChild(importBar(state.tab));
    const { importError } = state.data[state.tab];
    if (importError) {
      const what = state.tab === 'mcp' ? 'MCP servers' : 'skills';
      content.appendChild(
        element('div', 'notice error', `Imported ${what} not shown: ${importError}`)
      );
    }
  }

  const items = itemsFor(state.tab).filter(matches);
  if (!items.length) {
    const message = state.query
      ? `No matches for “${state.query}”.`
      : 'No entries in this catalog.';
    content.appendChild(element('div', 'empty', message));
    return;
  }

  const grid = element('div', 'grid');
  for (const item of items) {
    grid.appendChild(card(item, state.tab));
  }
  content.appendChild(grid);
}

tabs.addEventListener('click', (event) => {
  const button = event.target.closest('[data-tab]');
  if (!button) {
    return;
  }
  state.tab = button.dataset.tab;
  render();
});

search.addEventListener('input', () => {
  state.query = search.value.trim().toLowerCase();
  render();
});

refresh.addEventListener('click', () => {
  state.loading = true;
  state.notice = null;
  render();
  vscode.postMessage({ type: 'refresh' });
});

channel.addEventListener('click', () => vscode.postMessage({ type: 'chooseChannel' }));

updateSelf.addEventListener('click', () => {
  if (state.updatingSelf) {
    return;
  }
  state.updatingSelf = true;
  state.notice = null;
  render();
  vscode.postMessage({ type: 'updateSelf', checkOnly: !state.update });
});

content.addEventListener('click', (event) => {
  const button = event.target.closest('[data-action]');
  if (!button || button.disabled) {
    return;
  }
  const action = button.dataset.action;
  const id = button.dataset.id;
  state.busy = { id, action };
  state.notice = null;
  render();
  const type = {
    install: 'installLanguage',
    remove: 'removeLanguage',
    create: 'createProject',
    enableMcp: 'enableMcp',
    disableMcp: 'disableMcp',
    importMcp: 'importMcp',
    configureMcp: 'configureMcp',
    forgetMcp: 'forgetMcp',
    signInMcp: 'signInMcp',
    openMcpConfig: 'openMcpConfig',
    setSecret: 'setSecret',
    installSkill: 'installSkill',
    removeSkill: 'removeSkill',
    importSkill: 'importSkill',
    updateSkill: 'updateSkill',
    forgetSkill: 'forgetSkill',
    setupSearchSkills: 'setupSearchSkills',
    setupMechanusModels: 'setupMechanusModels',
    setupProxmox: 'setupProxmox',
    setupKubernetes: 'setupKubernetes',
  }[action];
  if (type) {
    const message = { type, id };
    if (action === 'setSecret') {
      message.secret = button.dataset.secret;
    }
    vscode.postMessage(message);
  }
});

window.addEventListener('message', (event) => {
  const message = event.data;
  if (message.type === 'data') {
    state.data = message.data;
    state.repo = message.repo;
    state.channel = message.channel || '';
    state.error = null;
    state.loading = false;
    state.busy = null;
    render();
  } else if (message.type === 'error') {
    state.error = message.message || 'Unable to load the catalog.';
    state.loading = false;
    state.busy = null;
    render();
  } else if (message.type === 'actionError') {
    state.busy = null;
    if (message.self === true) {
      state.updatingSelf = false;
    }
    state.notice = { kind: 'error', message: message.message || 'Action failed.' };
    render();
  } else if (message.type === 'actionCancelled') {
    state.busy = null;
    if (message.self === true) {
      state.updatingSelf = false;
    }
    render();
  } else if (message.type === 'notice') {
    state.busy = null;
    if (message.self === true) {
      state.updatingSelf = false;
    }
    state.notice = { kind: message.kind || 'info', message: message.message };
    render();
  } else if (message.type === 'update') {
    // It arrives at every focus: drawing the same page again would lose a click.
    if (JSON.stringify(message.update) !== JSON.stringify(state.update)) {
      state.update = message.update;
      render();
    }
  } else if (message.type === 'selfUpdateBusy') {
    state.updatingSelf = Boolean(message.busy);
    if (message.busy) {
      state.notice = null;
    }
    render();
  }
});

render();
vscode.postMessage({ type: 'ready' });
