const { execFile, spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { promisify } = require('util');
const vscode = require('vscode');

const execFileAsync = promisify(execFile);

const CATALOGS = {
  languages: 'languages.json',
  mcp: 'mcp.json',
  skills: 'skills.json',
};

function readCatalog(extensionUri, name) {
  const file = path.join(extensionUri.fsPath, 'catalog', CATALOGS[name]);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function readCatalogs(extensionUri) {
  return {
    languages: readCatalog(extensionUri, 'languages'),
    mcp: readCatalog(extensionUri, 'mcp'),
    skills: readCatalog(extensionUri, 'skills'),
  };
}

function nonce() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let value = '';
  for (let i = 0; i < 32; i += 1) {
    value += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return value;
}

function expandPath(value) {
  if (!value) {
    return '';
  }
  if (value === '~') {
    return os.homedir();
  }
  if (value.startsWith('~/') || value.startsWith('~\\')) {
    return path.join(os.homedir(), value.slice(2));
  }
  return value;
}

function isWindowsPath(value) {
  return (
    /^[A-Za-z]:[\\/]/.test(value) ||
    /^\\\\wsl\$\\/i.test(value) ||
    /^\\\\wsl\.localhost\\/i.test(value) ||
    /^\/\/wsl\$\//i.test(value) ||
    /^\/\/wsl\.localhost\//i.test(value)
  );
}

function cleanPathInput(value) {
  let text = String(value || '').trim();
  if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) {
    text = text.slice(1, -1).trim();
  }
  return text;
}

function stripFinalNewline(value) {
  const text = String(value || '');
  if (text.endsWith('\r\n')) {
    return text.slice(0, -2);
  }
  if (text.endsWith('\n')) {
    return text.slice(0, -1);
  }
  return text;
}

async function toWslPath(value) {
  const { stdout } = await execFileAsync('wslpath', ['-u', value], {
    env: childEnv(),
    timeout: 5000,
    maxBuffer: 1024 * 1024,
  });
  const converted = stripFinalNewline(stdout);
  if (!converted) {
    throw new Error('wslpath returned no path');
  }
  return converted;
}

function errorReason(error) {
  return (error && error.message) || String(error);
}

async function openPath() {
  const raw = await vscode.window.showInputBox({
    prompt: 'Path to open (Windows or Linux)',
    placeHolder: 'C:\\Users\\me\\project or /home/me/project',
  });
  if (raw === undefined) {
    return;
  }
  const input = cleanPathInput(raw);
  if (!input) {
    return;
  }
  let resolved;
  if (isWindowsPath(input)) {
    try {
      resolved = await toWslPath(input);
    } catch {
      const message = process.env.WSL_DISTRO_NAME
        ? `Could not convert Windows path: ${input}`
        : 'Windows paths work only inside WSL (wslpath is not available or failed).';
      await vscode.window.showErrorMessage(message);
      return;
    }
  } else if (input === '~' || input.startsWith('~/')) {
    resolved = expandPath(input);
  } else if (input.startsWith('/')) {
    resolved = input;
  } else {
    await vscode.window.showErrorMessage(
      'Enter a full path, for example C:\\Users\\me\\project or /home/me/project'
    );
    return;
  }
  let stat;
  try {
    stat = fs.statSync(resolved);
  } catch (error) {
    if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) {
      await vscode.window.showErrorMessage(`Path does not exist: ${resolved}`);
    } else {
      await vscode.window.showErrorMessage(
        `Could not access ${resolved}: ${errorReason(error)}`
      );
    }
    return;
  }
  try {
    if (stat.isDirectory()) {
      await vscode.commands.executeCommand(
        'vscode.openFolder',
        vscode.Uri.file(resolved),
        true
      );
    } else {
      await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(resolved));
    }
  } catch (error) {
    await vscode.window.showErrorMessage(
      `Could not open ${resolved}: ${errorReason(error)}`
    );
  }
}

function repoCandidates() {
  const candidates = [];
  const configured = vscode.workspace.getConfiguration('openCodev').get('repoPath');
  if (configured) {
    candidates.push(expandPath(configured));
  }
  // Written by install.sh: the checkout it ran from.
  try {
    const saved = fs
      .readFileSync(path.join(os.homedir(), '.config', 'opencode', 'open-codev.repo'), 'utf8')
      .trim();
    if (saved) {
      candidates.push(saved);
    }
  } catch {
    // not installed yet, or an older install: fall through
  }
  for (const folder of vscode.workspace.workspaceFolders || []) {
    candidates.push(folder.uri.fsPath);
  }
  candidates.push(path.join(os.homedir(), 'open-coDEV'));
  return candidates;
}

function findRepo() {
  for (const candidate of repoCandidates()) {
    if (
      candidate &&
      fs.existsSync(path.join(candidate, 'languages')) &&
      fs.existsSync(path.join(candidate, 'scripts', 'apply_lang.py'))
    ) {
      return candidate;
    }
  }
  return undefined;
}

// Where the editor reads user settings and snippets. In a WSL window this
// extension runs in the WSL server, whose own User folder the editor ignores:
// use the Windows profile that scripts/wsl_editor.py saved at install time.
function userDir(context) {
  if (vscode.env.remoteName === 'wsl') {
    try {
      const file = path.join(os.homedir(), '.config', 'opencode', 'wsl-editor.json');
      const windows = JSON.parse(fs.readFileSync(file, 'utf8')).user_dir;
      if (windows && fs.existsSync(windows)) {
        return windows;
      }
    } catch {
      // not set up by open-coDEV: use the server folder
    }
  }
  return path.dirname(path.dirname(context.globalStorageUri.fsPath));
}

function childEnv() {
  const extras = [
    path.join(os.homedir(), '.local', 'bin'),
    path.join(os.homedir(), '.local', 'share', 'open-codev', 'node', 'current', 'bin'),
  ];
  return {
    ...process.env,
    PATH: [...extras, process.env.PATH || ''].join(path.delimiter),
  };
}

async function runApply(root, args) {
  const script = path.join(root, 'scripts', 'apply_lang.py');
  const { stdout } = await execFileAsync('python3', [script, ...args], {
    cwd: root,
    env: childEnv(),
    maxBuffer: 1024 * 1024,
  });
  return JSON.parse(stdout);
}

async function runExec(command, args, options = {}) {
  const { stdout, stderr } = await execFileAsync(command, args, {
    cwd: options.cwd,
    env: options.env || childEnv(),
    timeout: options.timeout || 60000,
    maxBuffer: 4 * 1024 * 1024,
  });
  return { stdout, stderr };
}

// Runs update.py without a shell, returning stdout/stderr for any exit code.
// Shared by every window: when we last looked, and what we found.
const UPDATE_CHECK = path.join(os.homedir(), '.config', 'opencode', 'update-check.json');
const UPDATE_CHECK_EVERY = 24 * 60 * 60 * 1000;

function readUpdateCheck() {
  try {
    const data = JSON.parse(fs.readFileSync(UPDATE_CHECK, 'utf8'));
    return data && typeof data === 'object' ? data : {};
  } catch {
    return {};
  }
}

function writeUpdateCheck(data) {
  const temp = `${UPDATE_CHECK}.${process.pid}.tmp`;
  fs.mkdirSync(path.dirname(UPDATE_CHECK), { recursive: true });
  fs.writeFileSync(temp, JSON.stringify(data) + '\n');
  fs.renameSync(temp, UPDATE_CHECK);
}

function installedCommit() {
  try {
    const file = path.join(os.homedir(), '.config', 'opencode', 'install.commit');
    return fs.readFileSync(file, 'utf8').trim();
  } catch {
    return '';
  }
}

function parseUpdateCheck(stdout) {
  const lines = String(stdout || '').split(/\r?\n/);
  const counts = String(stdout || '').match(/^behind: (\d+), ahead: (\d+)$/m) || [];
  return {
    available: lines.includes('update available'),
    latest: (lines.find((line) => line.startsWith('latest: ')) || '').slice(8),
    count: Number(counts[1] || 0),
    ahead: Number(counts[2] || 0),
    release: (lines.find((line) => line.startsWith('release: ')) || '').slice(9),
    titles: lines.filter((line) => line.startsWith('  * ')).map((line) => line.slice(4)),
  };
}

// The channel is the branch of the checkout: see CHANNELS in scripts/update.py.
function readChannel(root) {
  try {
    const head = fs.readFileSync(path.join(root, '.git', 'HEAD'), 'utf8').trim();
    const branch = head.replace(/^ref: refs\/heads\//, '');
    return branch === 'main' ? 'latest' : branch === head ? 'none' : branch;
  } catch {
    return '';
  }
}

function updateSummary(found) {
  if (found.release) {
    return `Version ${found.release.replace(/^v/, '')}`;
  }
  return found.count
    ? `${found.count} new ${found.count === 1 ? 'commit' : 'commits'}`
    : 'Already downloaded, but not installed yet.';
}

function runUpdateScript(root, args, timeout, env = {}) {
  const script = path.join(root, 'scripts', 'update.py');
  return new Promise((resolve) => {
    execFile(
      'python3',
      [script, '--repo', root, ...args],
      {
        cwd: root,
        env: { ...childEnv(), ...env },
        timeout,
        maxBuffer: 4 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        let code = 0;
        if (error) {
          code = typeof error.code === 'number' ? error.code : -1;
        }
        resolve({ code, stdout: stdout || '', stderr: stderr || '', error });
      }
    );
  });
}

function updateFailureReason(result) {
  const lines = [
    ...String((result && result.stdout) || '').split('\n'),
    ...String((result && result.stderr) || '').split('\n'),
  ]
    .map((line) => line.trim())
    .filter(Boolean);
  const errors = lines.filter((line) => /^error:/i.test(line));
  if (errors.length) {
    return errors[errors.length - 1];
  }
  const code = result && typeof result.code === 'number' ? result.code : -1;
  return `update failed (exit ${code})`;
}

function runWithInput(command, args, input, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env || childEnv(),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new Error('command timed out'));
    }, options.timeout || 10000);
    child.stdin.on('error', () => {});
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        reject(new Error(stderr.trim() || `exit code ${code}`));
      }
    });
    child.stdin.end(String(input));
  });
}

function readSkillsLock() {
  const file = path.join(os.homedir(), '.config', 'opencode', 'skills.lock.json');
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return {
      skills: data && typeof data.skills === 'object' ? data.skills : {},
      plugins: data && typeof data.plugins === 'object' ? data.plugins : {},
      error: '',
    };
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      return { skills: {}, plugins: {}, error: '' };
    }
    return {
      skills: {},
      plugins: {},
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

// id -> commit from the repository catalog, so cards follow the pin after a
// git pull. Missing or unreadable file: each card falls back to its bundled commit.
function readCatalogCommits(root) {
  if (!root) {
    return {};
  }
  try {
    const data = JSON.parse(
      fs.readFileSync(path.join(root, 'skills', 'catalog.json'), 'utf8')
    );
    const commits = {};
    for (const entry of data && Array.isArray(data.skills) ? data.skills : []) {
      if (entry && typeof entry.id === 'string' && typeof entry.commit === 'string') {
        commits[entry.id] = entry.commit;
      }
    }
    return commits;
  } catch {
    return {};
  }
}

// Skills imported by the user (scripts/skill_import.py). They live outside the
// repo and are merged with the bundled catalog every time the Shop loads.
function readImportedSkills() {
  const file = path.join(os.homedir(), '.config', 'opencode', 'skills.user.json');
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    const missing = error && error.code === 'ENOENT';
    return { skills: [], error: missing ? '' : `skills.user.json: ${errorText(error)}` };
  }
  const items = data && Array.isArray(data.skills) ? data.skills : [];
  return {
    skills: items
      .filter((item) => item && /^[a-z0-9]+([._-][a-z0-9]+)*$/.test(item.id))
      .map((item) => ({
        id: item.id,
        name: String(item.name || item.id),
        description: String(item.description || ''),
        default: false,
        kind: 'skill',
        imported: true,
        type: item.type === 'local' ? 'local' : 'git',
        repo: String(item.repo || ''),
        ref: String(item.ref || ''),
        commit: String(item.commit || ''),
        path: String(item.path || ''),
        license: String(item.license || 'UNKNOWN'),
        autoinvoke: false,
      })),
    error: '',
  };
}

// MCP servers imported by the user (scripts/mcp_import.py), like the skills above.
function readImportedMcp() {
  const file = path.join(os.homedir(), '.config', 'opencode', 'mcp.user.json');
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    const missing = error && error.code === 'ENOENT';
    return { servers: [], error: missing ? '' : `mcp.user.json: ${errorText(error)}` };
  }
  const items = data && Array.isArray(data.servers) ? data.servers : [];
  return {
    servers: items
      .filter((item) => item && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(item.id))
      .map((item) => ({
        id: item.id,
        name: String(item.name || item.id),
        description: String(item.description || ''),
        type: item.type === 'remote' ? 'remote' : 'local',
        default: false,
        imported: true,
        requires: Array.isArray(item.requires) ? item.requires : [],
        secrets: Array.isArray(item.secrets) ? item.secrets : [],
      })),
    error: '',
  };
}

function mcpPreview(server) {
  const lines = [
    `${server.id} (${server.type})`,
    `${server.type === 'local' ? 'Command' : 'URL'}: ${server.target}`,
  ];
  if (server.cwd) {
    lines.push(`Folder: ${server.cwd}`);
  }
  for (const field of server.fields.slice(1)) {
    const value = field.secret ? (field.set ? 'secret, found' : 'secret, to be set') : field.value;
    lines.push(`${field.label}: ${value || 'to be set'}`);
  }
  return [...lines, ...server.warnings.map((text) => `⚠ ${text}`)].join('\n');
}

function errorText(error) {
  return error instanceof Error ? error.message : String(error);
}

function shortCommit(value) {
  return String(value || '').replace(/^(sha256:)?(.{0,12}).*$/, '$1$2');
}

// What the user must see before an import or an update, for a modal dialog.
function skillPreview(skill) {
  const size = skill.files.reduce((sum, file) => sum + file.size, 0);
  const some = (items, max) =>
    items.slice(0, max).join(', ') +
    (items.length > max ? `, +${items.length - max} more (see Output)` : '');
  const lines = [
    `${skill.id} (${skill.path}) — license: ${skill.license}`,
    skill.description.slice(0, 200),
    `Copies ${skill.files.length} file(s), ${(size / 1024).toFixed(1)} KB: ${some(
      skill.files.map((file) => file.path),
      8
    )}`,
  ];
  if (skill.skipped.length) {
    lines.push(`Left out: ${some(skill.skipped.map((item) => item.path), 6)}`);
  }
  for (const warning of skill.warnings.slice(0, 5)) {
    lines.push(`⚠ ${warning}`);
  }
  if (skill.warnings.length > 5) {
    lines.push(`⚠ +${skill.warnings.length - 5} more warnings (see Output)`);
  }
  return lines.join('\n');
}

function readSearchSetupKeys() {
  const keys = [];
  try {
    const cred = JSON.parse(
      fs.readFileSync(path.join(os.homedir(), '.openclaw', 'credentials', 'search.json'), 'utf8')
    );
    if (cred && cred.exa) {
      keys.push('exa');
    }
    if (cred && cred.tavily) {
      keys.push('tavily');
    }
    if (cred && cred.grok && cred.grok.apiKey) {
      keys.push('grok');
    }
  } catch {
    // missing or invalid credentials file: no keys
  }
  try {
    const env = fs.readFileSync(
      path.join(os.homedir(), '.config', 'opencode', 'skills', 'mineru-extract', '.env'),
      'utf8'
    );
    const match = env.match(/^MINERU_TOKEN=(.+)$/m);
    if (match && match[1].trim()) {
      keys.push('mineru');
    }
  } catch {
    // missing .env: no MinerU token
  }
  return keys;
}

function readManagedMcp() {
  try {
    const file = path.join(os.homedir(), '.config', 'opencode', 'mcp-managed.json');
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return data && typeof data.managed === 'object' ? data.managed : {};
  } catch {
    return {};
  }
}

// OpenCode starts MCP servers lazily: when this call also starts the background
// service, the list is empty at first and then "pending" for some seconds. Wait
// for the servers we manage; with none there is nothing to wait for.
async function mcpRuntimeStates(expected = [], timeoutMs = 12000) {
  const deadline = Date.now() + timeoutMs;
  try {
    for (;;) {
      const { stdout } = await runExec('opencode', ['mcp', 'list'], { timeout: 30000 });
      const states = {};
      const errors = {};
      for (const line of stdout.split('\n')) {
        const match = line.trim().match(/^\S+\s+([A-Za-z0-9_-]+)\s+([a-z_]+)\b/);
        if (
          match &&
          (/^(connected|disabled|error|failed|pending)$/.test(match[2]) ||
            expected.includes(match[1]))
        ) {
          // "needs authentication": a remote server that wants a sign-in.
          states[match[1]] = match[2] === 'needs' ? 'needs_auth' : match[2];
          const reason = line.match(/\bfailed: (.+)$/);
          if (reason) {
            errors[match[1]] = reason[1].trim().slice(0, 300);
          }
        }
      }
      const settled = expected.every((id) => states[id] && states[id] !== 'pending');
      if (settled || Date.now() >= deadline) {
        return { states, errors, error: '' };
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  } catch (error) {
    return {
      states: {},
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function mcpCatalogStatus(root) {
  const { stdout } = await runExec(
    'python3',
    [path.join(root, 'scripts', 'install_mcp.py'), 'list', '--json'],
    { cwd: root, timeout: 20000 }
  );
  return JSON.parse(stdout);
}

async function waitForExtension(id, timeout = 6000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (vscode.extensions.getExtension(id)) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return Boolean(vscode.extensions.getExtension(id));
}

class ShopProvider {
  constructor(context) {
    this.context = context;
    this.extensionUri = context.extensionUri;
    this.view = undefined;
    this.catalogs = undefined;
    this.savedSecrets = new Set();
    this.updatingSelf = false;
    this.checkingSelf = false;
    this.updateItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 50);
    this.updateItem.command = 'openCodev.update';
    this.output = vscode.window.createOutputChannel('open-coDEV Shop');
  }

  resolveWebviewView(view) {
    this.view = view;
    view.onDidDispose(() => {
      if (this.view === view) {
        this.view = undefined;
      }
    });
    view.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'media')],
    };
    view.webview.html = this.html(view.webview);
    this.showUpdate();
    view.webview.onDidReceiveMessage(async (message) => {
      try {
        if (message.type === 'ready' || message.type === 'refresh') {
          this.showUpdate();
          await this.postData();
        } else if (message.type === 'installLanguage') {
          await this.installLanguage(message.id);
        } else if (message.type === 'removeLanguage') {
          await this.removeLanguage(message.id);
        } else if (message.type === 'createProject') {
          await this.createProject(message.id);
        } else if (message.type === 'enableMcp') {
          await this.enableMcp(message.id);
        } else if (message.type === 'disableMcp') {
          await this.disableMcp(message.id);
        } else if (message.type === 'importMcp') {
          await this.importMcp();
        } else if (message.type === 'configureMcp') {
          await this.configureMcp(message.id);
        } else if (message.type === 'forgetMcp') {
          await this.forgetMcp(message.id);
        } else if (message.type === 'signInMcp') {
          await this.signInMcp(message.id);
        } else if (message.type === 'openMcpConfig') {
          await this.openMcpConfig();
        } else if (message.type === 'setSecret') {
          await this.setSecret(message.id, message.secret);
        } else if (message.type === 'installSkill') {
          await this.installSkill(message.id);
        } else if (message.type === 'removeSkill') {
          await this.removeSkill(message.id);
        } else if (message.type === 'importSkill') {
          await this.importSkill();
        } else if (message.type === 'updateSkill') {
          await this.updateSkill(message.id);
        } else if (message.type === 'forgetSkill') {
          await this.removeSkill(message.id, true);
        } else if (message.type === 'setupSearchSkills') {
          await this.setupSearchSkills(message.id);
        } else if (message.type === 'setupMechanusModels') {
          await this.setupMechanusModels(message.id);
        } else if (message.type === 'setupProxmox') {
          await this.setupProxmox(message.id);
        } else if (message.type === 'setupKubernetes') {
          await this.setupKubernetes(message.id);
        } else if (message.type === 'updateSelf') {
          await this.updateSelf(message.checkOnly === true);
        } else if (message.type === 'chooseChannel') {
          await this.chooseChannel();
        }
      } catch (error) {
        const text = error instanceof Error ? error.message : String(error);
        this.output.appendLine(`error: ${text}`);
        this.post({ type: 'actionError', message: text });
      }
    });
  }

  post(message) {
    if (this.view) {
      this.view.webview.postMessage(message);
    }
  }

  html(webview) {
    const token = nonce();
    const styleUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'media', 'shop.css')
    );
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'media', 'shop.js')
    );
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} data:; style-src ${webview.cspSource}; script-src 'nonce-${token}';">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link rel="stylesheet" href="${styleUri}">
  <title>open-coDEV Shop</title>
</head>
<body>
  <header class="shop-header">
    <div>
      <h1>open-coDEV</h1>
      <p class="subtitle">Languages, MCP servers, and skills available in this repo.</p>
      <button id="channel" class="link-button" type="button" hidden></button>
    </div>
    <div class="header-actions">
      <button id="update-self" class="text-button" type="button" title="open-coDEV itself: look for a new version, or install it">Check for updates</button>
      <button id="refresh" class="icon-button" title="Refresh catalog" aria-label="Refresh catalog">&#x21bb;</button>
    </div>
  </header>
  <div class="toolbar">
    <nav id="tabs" class="tabs" role="tablist" aria-label="Shop sections">
      <button class="tab" data-tab="languages" role="tab" aria-selected="true">Languages <span class="count" data-count="languages">0</span></button>
      <button class="tab" data-tab="mcp" role="tab" aria-selected="false">MCP <span class="count" data-count="mcp">0</span></button>
      <button class="tab" data-tab="skills" role="tab" aria-selected="false">Skills <span class="count" data-count="skills">0</span></button>
    </nav>
    <input id="search" class="search" type="search" placeholder="Filter..." aria-label="Filter catalog">
  </div>
  <main id="content" class="content" aria-live="polite">
    <div class="empty">Loading catalogs...</div>
  </main>
  <footer class="footer">
    Catalogs are generated from the repository manifests.
  </footer>
  <script nonce="${token}" src="${scriptUri}"></script>
</body>
</html>`;
  }

  async languageStatus(item) {
    const missingExtensions = (item.extensions || []).filter(
      (id) => !vscode.extensions.getExtension(id)
    );
    const root = findRepo();
    let settingsMissing = [];
    let snippetsMissing = [];
    let toolsMissing = [];
    let toolsHint = '';
    let checkError = '';
    if (root) {
      try {
        const result = await runApply(root, [
          '--lang',
          item.id,
          '--user-dir',
          userDir(this.context),
          '--check',
          '--json',
        ]);
        settingsMissing = result.settingsMissing || [];
        snippetsMissing = result.snippetsMissing || [];
        toolsMissing = result.toolsMissing || [];
        toolsHint = result.toolsHint || '';
      } catch (error) {
        checkError = error instanceof Error ? error.message : String(error);
      }
    }
    let status = 'missing';
    if (missingExtensions.length === 0) {
      if (!root) {
        status = 'partial';
      } else if (settingsMissing.length === 0 && snippetsMissing.length === 0 && !checkError) {
        status = 'installed';
      } else {
        status = 'partial';
      }
    }
    return {
      ...item,
      missingExtensions,
      settingsMissing,
      snippetsMissing,
      toolsMissing,
      toolsHint,
      checkError,
      repo: Boolean(root),
      status,
      canCreate: Boolean(item.template),
    };
  }

  async mcpStatus() {
    const base = (this.catalogs && this.catalogs.mcp && this.catalogs.mcp.servers) || [];
    const root = findRepo();
    if (!root) {
      return base.map((item) => ({
        ...item,
        configured: false,
        runtime: 'not configured',
        state: 'available',
        missing: [],
        disabledReason: [],
        requiredSecrets: [],
        secretActions: [],
        runtimeError: '',
        repo: false,
      }));
    }
    let catalog = [];
    let runtime = { states: {}, error: '' };
    try {
      [catalog, runtime] = await Promise.all([
        mcpCatalogStatus(root),
        mcpRuntimeStates(Object.keys(readManagedMcp())),
      ]);
    } catch (error) {
      runtime = {
        states: {},
        error: error instanceof Error ? error.message : String(error),
      };
    }
    const byId = new Map((catalog || []).map((item) => [item.id, item]));
    const managed = readManagedMcp();
    return base.map((item) => {
      const check = byId.get(item.id) || item;
      const info = managed[item.id];
      const configured = Boolean(info);
      const runtimeState = runtime.states[item.id] || '';
      let state = 'available';
      if (configured) {
        if (runtimeState === 'connected') {
          state = 'connected';
        } else if (runtimeState === 'disabled') {
          state = 'disabled';
        } else if (runtimeState === 'needs_auth') {
          state = 'needs_auth';
        } else if (runtimeState === 'error' || runtimeState === 'failed') {
          state = 'error';
        } else {
          state = 'configured';
        }
      }
      const required = (check.requires || [])
        .filter((value) => typeof value === 'string' && value.startsWith('secret:'))
        .map((value) => value.slice(7));
      const tokenLike = (check.secrets || []).filter((name) => /_(KEY|TOKEN)$/.test(name));
      const secretActions = Array.from(new Set([...required, ...tokenLike])).map((name) => ({
        name,
        label: name === 'CONTEXT7_API_KEY' ? 'Set API key' : 'Set token',
        required: required.includes(name),
      }));
      return {
        ...item,
        ...check,
        configured,
        runtime: runtimeState || (configured ? 'configured' : 'not configured'),
        state,
        missing: check.missing || [],
        disabledReason:
          info && Array.isArray(info.missing) ? info.missing : [],
        requiredSecrets: required,
        // Imported servers have Configure for all of their settings.
        secretActions: item.imported ? [] : secretActions,
        runtimeError: runtime.error,
        serverError: (configured && runtime.errors && runtime.errors[item.id]) || '',
        // The card shows Enable/Repair/Disable only when the repo is known.
        repo: true,
      };
    });
  }

  skillsStatus() {
    const base =
      (this.catalogs && this.catalogs.skills && this.catalogs.skills.skills) || [];
    const lock = readSkillsLock();
    const skillsDir = path.join(os.homedir(), '.config', 'opencode', 'skills');
    const root = findRepo();
    const hasRepo = Boolean(root);
    const catalogCommits = readCatalogCommits(root);
    return base.map((item) => {
      const managed = ['skill', 'pack', 'plugin', 'cli'].includes(item.kind);
      const entries = Object.values(lock.skills).filter(
        (entry) => entry && entry.pack === item.id
      );
      const missingDirs = entries
        .filter(
          (entry) =>
            !entry.id || !fs.existsSync(path.join(skillsDir, String(entry.id)))
        )
        .map((entry) => entry.id);
      const pluginRecord = item.plugin ? lock.plugins[item.id] : null;
      const pluginMissing =
        Boolean(item.plugin) &&
        !(pluginRecord && pluginRecord.agents_dir && fs.existsSync(pluginRecord.agents_dir));
      let status = 'missing';
      if (!managed) {
        status = 'external';
      } else if (entries.length > 0) {
        status = missingDirs.length || pluginMissing ? 'partial' : 'installed';
      }
      const setupKeys = item.id === 'search-skills' ? readSearchSetupKeys() : undefined;
      const reference = item.imported
        ? item.commit
        : Object.prototype.hasOwnProperty.call(catalogCommits, item.id)
          ? catalogCommits[item.id]
          : item.commit;
      let outdated = false;
      let installedCommit = '';
      if (!item.imported && managed && status === 'installed' && reference) {
        const mismatch = entries.find(
          (entry) =>
            typeof entry.commit === 'string' &&
            entry.commit !== '' &&
            entry.commit !== reference
        );
        if (mismatch) {
          outdated = true;
          installedCommit = mismatch.commit;
        }
      }
      return {
        ...item,
        commit: reference,
        managed,
        installedCount: entries.length,
        missingDirs,
        status,
        lockError: lock.error,
        repo: hasRepo,
        // `repo` above says whether actions are available; this is the origin.
        origin: item.repo,
        setupKeys,
        outdated,
        installedCommit,
        availableCommit: outdated ? reference : '',
      };
    });
  }

  async mechanusStatus() {
    const root = findRepo();
    if (!root) {
      return {};
    }
    try {
      const { stdout } = await runExec(
        'python3',
        [path.join(root, 'scripts', 'mechanus_setup.py'), '--status', '--json'],
        { cwd: root, timeout: 20000 }
      );
      return JSON.parse(stdout);
    } catch {
      return {};
    }
  }

  async proxmoxStatus() {
    const root = findRepo();
    if (!root) {
      return {};
    }
    try {
      const { stdout } = await runExec(
        'python3',
        [path.join(root, 'scripts', 'proxmox_setup.py'), '--status', '--json'],
        { cwd: root, timeout: 20000 }
      );
      return JSON.parse(stdout);
    } catch {
      return {};
    }
  }

  async postData() {
    if (!this.view) {
      return;
    }
    try {
      this.catalogs = readCatalogs(this.extensionUri);
      const imported = readImportedSkills();
      const importedIds = new Set(imported.skills.map((item) => item.id));
      this.catalogs.skills.skills = [
        ...this.catalogs.skills.skills.filter((item) => !importedIds.has(item.id)),
        ...imported.skills,
      ];
      const importedMcp = readImportedMcp();
      const bundled = new Set(this.catalogs.mcp.servers.map((item) => item.id));
      this.catalogs.mcp.servers = [
        ...this.catalogs.mcp.servers,
        ...importedMcp.servers.filter((item) => !bundled.has(item.id)),
      ];
      const [languages, mcp, mechanusModels, proxmox] = await Promise.all([
        Promise.all(
          this.catalogs.languages.languages.map((item) => this.languageStatus(item))
        ),
        this.mcpStatus(),
        this.mechanusStatus(),
        this.proxmoxStatus(),
      ]);
      const mcpWithSetup = mcp.map((item) =>
        item.id === 'proxmox' ? { ...item, setup: proxmox } : item
      );
      const skills = this.skillsStatus().map((item) =>
        item.id === 'mechanus'
          ? { ...item, models: mechanusModels }
          : item
      );
      this.post({
        type: 'data',
        data: {
          ...this.catalogs,
          languages: { ...this.catalogs.languages, languages },
          mcp: {
            ...this.catalogs.mcp,
            servers: mcpWithSetup,
            importError: importedMcp.error,
          },
          skills: { ...this.catalogs.skills, skills, importError: imported.error },
        },
        repo: findRepo() || null,
        channel: readChannel(findRepo() || ''),
      });
    } catch (error) {
      this.post({
        type: 'error',
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  language(id) {
    if (!this.catalogs) {
      return undefined;
    }
    return this.catalogs.languages.languages.find((item) => item.id === id);
  }

  // Extensions of this pack that another fully installed pack also needs
  // (CodeLLDB: C and Rust; Even Better TOML: Python and Rust).
  sharedExtensions(item) {
    const others = this.catalogs.languages.languages.filter(
      (other) =>
        other.id !== item.id &&
        (other.extensions || []).every((id) => vscode.extensions.getExtension(id))
    );
    return (item.extensions || []).filter((id) =>
      others.some((other) => (other.extensions || []).includes(id))
    );
  }

  async installLanguage(id) {
    const item = this.language(id);
    const root = findRepo();
    if (!item || !root) {
      throw new Error('open-coDEV repository not found; set openCodev.repoPath');
    }
    const installed = [];
    for (const extension of item.extensions || []) {
      if (!vscode.extensions.getExtension(extension)) {
        await vscode.commands.executeCommand(
          'workbench.extensions.installExtension',
          extension
        );
        await waitForExtension(extension);
        installed.push(extension);
      }
    }
    const result = await runApply(root, [
      '--lang',
      id,
      '--user-dir',
      userDir(this.context),
      '--json',
    ]);
    this.output.appendLine(`install ${id}: ${result.actions.join('; ')}`);
    const tools = (result.toolsMissing || []).length
      ? ` Missing tools: ${result.toolsMissing.join(', ')}. Install with: ${result.toolsHint}`
      : '';
    this.post({
      type: 'notice',
      message: `Installed ${item.name}: ${installed.length} extension(s), settings and snippets applied.${tools}`,
    });
    await this.postData();
    if (installed.length) {
      vscode.window.showInformationMessage(
        'open-coDEV: reload the window if the new extensions do not appear yet.'
      );
    }
  }

  async removeLanguage(id) {
    const item = this.language(id);
    const root = findRepo();
    if (!item || !root) {
      throw new Error('open-coDEV repository not found; set openCodev.repoPath');
    }
    const answer = await vscode.window.showWarningMessage(
      `Remove the ${item.name} pack? Extensions not used by another installed pack are uninstalled; settings and snippets are removed only when unchanged. Projects are never deleted.`,
      { modal: true },
      'Remove'
    );
    if (answer !== 'Remove') {
      this.post({ type: 'actionCancelled' });
      return;
    }
    const shared = this.sharedExtensions(item);
    if (shared.length) {
      this.output.appendLine(`remove ${id} kept extensions used by other packs: ${shared.join(', ')}`);
    }
    for (const extension of item.extensions || []) {
      if (!shared.includes(extension) && vscode.extensions.getExtension(extension)) {
        await vscode.commands.executeCommand(
          'workbench.extensions.uninstallExtension',
          extension
        );
      }
    }
    const result = await runApply(root, [
      '--lang',
      id,
      '--user-dir',
      userDir(this.context),
      '--remove',
      '--json',
    ]);
    this.output.appendLine(`remove ${id}: ${result.actions.join('; ')}`);
    if (result.skipped.length) {
      this.output.appendLine(`remove ${id} kept: ${result.skipped.join('; ')}`);
    }
    this.post({
      type: 'notice',
      message: `Removed ${item.name}. Settings/snippets that you changed were kept.`,
    });
    await this.postData();
  }

  async createProject(id) {
    const item = this.language(id);
    const root = findRepo();
    if (!item || !root) {
      throw new Error('open-coDEV repository not found; set openCodev.repoPath');
    }
    if (!item.template) {
      throw new Error(`${item.name} has no project template`);
    }
    const defaultUri =
      (vscode.workspace.workspaceFolders || [])[0]?.uri || vscode.Uri.file(os.homedir());
    const folder = await vscode.window.showOpenDialog({
      canSelectFiles: false,
      canSelectFolders: true,
      canSelectMany: false,
      defaultUri,
      openLabel: 'Create project here',
    });
    if (!folder || !folder.length) {
      this.post({ type: 'actionCancelled' });
      return;
    }
    const name = await vscode.window.showInputBox({
      prompt: `Project name for the ${item.name} template`,
      validateInput: (value) =>
        /^[A-Za-z][A-Za-z0-9._-]*$/.test(value)
          ? undefined
          : 'Use letters, numbers, dot, underscore, or hyphen',
    });
    if (!name) {
      this.post({ type: 'actionCancelled' });
      return;
    }
    const target = path.join(folder[0].fsPath, name);
    const script = path.join(root, 'scripts', 'new-project.sh');
    await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: `open-coDEV: creating ${name}`,
        cancellable: false,
      },
      async () => {
        try {
          const { stdout, stderr } = await execFileAsync(
            'bash',
            [script, '--lang', id, name],
            { cwd: folder[0].fsPath, env: childEnv(), maxBuffer: 4 * 1024 * 1024 }
          );
          if (stdout) {
            this.output.appendLine(stdout.trim());
          }
          if (stderr) {
            this.output.appendLine(stderr.trim());
          }
        } catch (error) {
          const detail =
            error && typeof error === 'object' && 'stderr' in error
              ? String(error.stderr)
              : String(error);
          this.output.appendLine(detail);
          this.output.show(true);
          throw new Error(`project creation failed: ${detail.split('\n')[0]}`);
        }
      }
    );
    const open = await vscode.window.showInformationMessage(
      `Created ${name} at ${target}`,
      'Open project'
    );
    if (open === 'Open project') {
      await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(target), true);
    }
    await this.postData();
  }

  mcpEntry(id) {
    const servers = (this.catalogs && this.catalogs.mcp && this.catalogs.mcp.servers) || [];
    return servers.find((item) => item.id === id);
  }

  skillEntry(id) {
    const skills =
      (this.catalogs && this.catalogs.skills && this.catalogs.skills.skills) || [];
    return skills.find((item) => item.id === id);
  }

  async installSkill(id) {
    const root = findRepo();
    const item = this.skillEntry(id);
    if (!root || !item) {
      throw new Error('open-coDEV repository not found; set openCodev.repoPath');
    }
    if (!['skill', 'pack', 'plugin', 'cli'].includes(item.kind)) {
      throw new Error(`${item.name} is external opt-in and is not installed by this installer`);
    }
    const dest = path.join(os.homedir(), '.config', 'opencode', 'skills');
    const lock = path.join(os.homedir(), '.config', 'opencode', 'skills.lock.json');
    const { stdout, stderr } = await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: `open-coDEV: installing ${item.name}`,
        cancellable: false,
      },
      () =>
        runExec(
          'python3',
          [
            path.join(root, 'scripts', 'install_skills.py'),
            'install',
            '--ids',
            id,
            '--dest',
            dest,
            '--lock',
            lock,
            '--strict',
          ],
          { cwd: root, timeout: 10 * 60 * 1000 }
        )
    );
    if (stdout) {
      this.output.appendLine(stdout.trim());
    }
    if (stderr) {
      this.output.appendLine(stderr.trim());
    }
    this.post({
      type: 'notice',
      message: item.imported
        ? `${item.name}: installed from ${item.repo} at the imported version.`
        : `${item.name}: installed from the pinned catalog.`,
    });
    await this.postData();
  }

  async runSkills(title, args) {
    const root = findRepo();
    if (!root) {
      throw new Error('open-coDEV repository not found; set openCodev.repoPath');
    }
    const script = path.join(root, 'scripts', 'install_skills.py');
    try {
      const { stdout, stderr } = await vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: `open-coDEV: ${title}`,
          cancellable: false,
        },
        () => runExec('python3', [script, ...args], { cwd: root, timeout: 10 * 60 * 1000 })
      );
      if (stderr) {
        this.output.appendLine(stderr.trim());
      }
      return stdout;
    } catch (error) {
      // The script explains refusals on stderr; execFile adds the command line.
      const text = error && error.stderr ? String(error.stderr).trim() : errorText(error);
      throw new Error(text.replace(/^error: /gm, ''));
    }
  }

  async importSkill() {
    const source = await vscode.window.showInputBox({
      title: 'Import skill',
      prompt: 'owner/repo, git URL, GitHub folder link, or local folder (/path or ~/path)',
      placeHolder: 'owner/repo',
      ignoreFocusOut: true,
      validateInput: (value) => {
        const text = value.trim();
        if (text.startsWith('-')) {
          return 'The source cannot start with a hyphen';
        }
        return /^\.\.?(\/|$)/.test(text) ? 'Use a full path for a local folder' : undefined;
      },
    });
    if (!source || !source.trim()) {
      this.post({ type: 'actionCancelled' });
      return;
    }
    const data = JSON.parse(
      await this.runSkills('reading the source', ['import', source.trim(), '--json'])
    );
    const refused = data.skills.filter((item) => item.error);
    for (const item of refused) {
      this.output.appendLine(`import refused: ${item.path}: ${item.error}`);
    }
    const available = data.skills.filter((item) => !item.error);
    if (!available.length) {
      const reasons = refused.slice(0, 3).map((item) => `${item.path}: ${item.error}`);
      throw new Error(`No skill can be imported from ${data.source}. ${reasons.join('; ')}`);
    }
    let chosen = available;
    if (data.skills.length > 1) {
      const picked = await vscode.window.showQuickPick(
        available.map((item) => ({
          label: item.id,
          description: item.path + (item.warnings.length ? ` · ${item.warnings.length} warning(s)` : ''),
          detail: item.description,
          skill: item,
        })),
        {
          title: `Import skills from ${data.source}`,
          placeHolder: refused.length
            ? `Choose the skills (${refused.length} not available, see Output)`
            : 'Choose the skills',
          canPickMany: true,
          matchOnDescription: true,
          matchOnDetail: true,
          ignoreFocusOut: true,
        }
      );
      if (!picked || !picked.length) {
        this.post({ type: 'actionCancelled' });
        return;
      }
      chosen = picked.map((item) => item.skill);
    }
    if (new Set(chosen.map((item) => item.id)).size !== chosen.length) {
      throw new Error('Two selected skills have the same name: import only one of them.');
    }
    this.output.appendLine(`import preview: ${JSON.stringify(chosen, null, 2)}`);
    const version = data.commit
      ? `${data.ref} @ ${shortCommit(data.commit)}`
      : 'local folder, current content';
    const previews = chosen.slice(0, 4).map(skillPreview);
    if (chosen.length > 4) {
      const rest = chosen.slice(4);
      const warned = rest.filter((item) => item.warnings.length).map((item) => item.id);
      previews.push(
        `+${rest.length} more: ${rest.map((item) => item.id).join(', ')} (details in Output)` +
          (warned.length ? `\n⚠ warnings in: ${warned.join(', ')}` : '')
      );
    }
    const answer = await vscode.window.showWarningMessage(
      `Import ${chosen.length} skill(s) from ${data.source}?`,
      {
        modal: true,
        detail: [
          version,
          ...previews,
          'A skill is instructions for your agent: import it only if you trust the source. Auto-invoke stays off.',
        ].join('\n\n'),
      },
      'Import'
    );
    if (answer !== 'Import') {
      this.post({ type: 'actionCancelled' });
      return;
    }
    const args = ['import', source.trim(), '--yes'];
    for (const item of chosen) {
      args.push('--select', item.path, '--expect', item.digest);
    }
    this.output.appendLine((await this.runSkills('importing skills', args)).trim());
    this.post({
      type: 'notice',
      message: `Imported from ${data.source}: ${chosen.map((item) => item.id).join(', ')}.`,
    });
    await this.postData();
  }

  async updateSkill(id) {
    const item = this.skillEntry(id);
    if (!item || !item.imported) {
      throw new Error(`${id} is not an imported skill`);
    }
    const [update] = JSON.parse(
      await this.runSkills(`checking ${item.name}`, ['update', '--ids', id, '--json'])
    ).updates;
    if (update.upToDate) {
      this.post({
        type: 'notice',
        message: `${item.name}: already up to date (${shortCommit(update.old)}).`,
      });
      return;
    }
    this.output.appendLine(`update preview: ${JSON.stringify(update, null, 2)}`);
    const changes = Object.entries(update.changes)
      .filter(([, names]) => names.length)
      .map(([kind, names]) => `${kind}: ${names.slice(0, 8).join(', ')}${names.length > 8 ? ', …' : ''}`);
    const answer = await vscode.window.showWarningMessage(
      `Update ${item.name} from ${update.source}?`,
      {
        modal: true,
        detail: [
          `Old: ${shortCommit(update.old)}\nNew: ${shortCommit(update.new)}`,
          changes.length ? changes.join('\n') : 'The installed files do not change.',
          skillPreview(update.skill),
          'The installed copy is replaced, including your changes to it.',
        ].join('\n\n'),
      },
      'Update'
    );
    if (answer !== 'Update') {
      this.post({ type: 'actionCancelled' });
      return;
    }
    const args = ['update', '--ids', id, '--yes', '--expect', update.skill.digest];
    this.output.appendLine((await this.runSkills(`updating ${item.name}`, args)).trim());
    this.post({
      type: 'notice',
      message: `${item.name}: updated ${shortCommit(update.old)} → ${shortCommit(update.new)}.`,
    });
    await this.postData();
  }

  async setupSearchSkills(id) {
    const root = findRepo();
    const item = this.skillEntry(id);
    if (!root || !item) {
      throw new Error('open-coDEV repository not found; set openCodev.repoPath');
    }
    const fields = [
      ['exa', 'Exa API key'],
      ['tavily', 'Tavily API key'],
      ['grok', 'Grok API key (optional)'],
      ['mineru', 'MinerU token (optional)'],
    ];
    const updates = {};
    for (const [key, label] of fields) {
      const value = await vscode.window.showInputBox({
        prompt: `${label} — empty to keep/skip`,
        password: true,
        ignoreFocusOut: true,
      });
      if (value === undefined) {
        this.post({ type: 'actionCancelled' });
        return;
      }
      if (value.trim()) {
        updates[key] = value.trim();
      }
    }
    if (!Object.keys(updates).length) {
      this.post({ type: 'notice', message: 'Search-skills: no keys changed.' });
      return;
    }
    const script = path.join(root, 'scripts', 'search_skills_setup.py');
    const { stdout, stderr } = await runWithInput(
      'python3',
      [script],
      JSON.stringify(updates),
      { cwd: root }
    );
    if (stdout) {
      this.output.appendLine(stdout.trim());
    }
    if (stderr) {
      this.output.appendLine(stderr.trim());
    }
    const configured = readSearchSetupKeys();
    this.post({
      type: 'notice',
      message: `Search-skills keys saved. Configured: ${configured.join(', ') || 'none'}.`,
    });
    await this.postData();
  }

  async setupMechanusModels(id) {
    const root = findRepo();
    const item = this.skillEntry(id);
    if (!root || !item) {
      throw new Error('open-coDEV repository not found; set openCodev.repoPath');
    }
    let models = [];
    try {
      const { stdout } = await runExec('opencode', ['models'], { timeout: 20000 });
      models = stdout
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
    } catch {
      models = [];
    }
    const current = await this.mechanusStatus();
    const agents = [
      ['MONOLITH-00', 'Orchestrator (primary)'],
      ['ASU-001', 'Builder (subagent)'],
      ['ARBITER', 'Arbiter (subagent)'],
      ['RECON', 'Vision (subagent)'],
    ];
    const updates = {};
    for (const [name, role] of agents) {
      const chosen = current[name] || '';
      if (models.length) {
        const base = chosen.split('#')[0];
        const listed = chosen && (models.includes(chosen) || models.includes(base));
        const items = [
          ...(listed ? [chosen] : []),
          ...models.filter((model) => model !== chosen),
        ].map((model) => ({
          label: model,
          description: [
            model === chosen ? 'current' : '',
            /free/i.test(model) ? 'free' : '',
          ]
            .filter(Boolean)
            .join(' · '),
        }));
        const selected = await vscode.window.showQuickPick(items, {
          title: `Mechanus model for ${name} — ${role}`,
          placeHolder: chosen ? `current: ${chosen}` : 'select a model',
        });
        if (!selected) {
          this.post({ type: 'actionCancelled' });
          return;
        }
        updates[name] = selected.label;
      } else {
        const value = await vscode.window.showInputBox({
          prompt: `Model for ${name} — ${role}`,
          value: chosen,
          ignoreFocusOut: true,
        });
        if (value === undefined) {
          this.post({ type: 'actionCancelled' });
          return;
        }
        if (value.trim()) {
          updates[name] = value.trim();
        }
      }
    }
    const script = path.join(root, 'scripts', 'mechanus_setup.py');
    const { stdout, stderr } = await runWithInput(
      'python3',
      [script],
      JSON.stringify(updates),
      { cwd: root }
    );
    if (stdout) {
      this.output.appendLine(stdout.trim());
    }
    if (stderr) {
      this.output.appendLine(stderr.trim());
    }
    this.post({
      type: 'notice',
      message: 'Mechanus models updated. Reload/restart the chat server if the old models stay selected.',
    });
    await this.postData();
  }

  async promptOptional(prompt, value, password = false) {
    const result = await vscode.window.showInputBox({
      prompt,
      value: value || '',
      password,
      ignoreFocusOut: true,
    });
    if (result === undefined) {
      this.post({ type: 'actionCancelled' });
      return null;
    }
    return result.trim();
  }

  async setupProxmox(id) {
    const root = findRepo();
    const item = this.mcpEntry(id);
    if (!root || !item) {
      throw new Error('open-coDEV repository not found; set openCodev.repoPath');
    }
    const status = await this.proxmoxStatus();
    const port = await vscode.window.showInputBox({
      prompt: 'Proxmox port',
      value: String(status.port || 8006),
      ignoreFocusOut: true,
      validateInput: (value) => {
        const parsed = Number(value);
        return Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535
          ? undefined
          : 'Enter a port between 1 and 65535';
      },
    });
    if (port === undefined) {
      this.post({ type: 'actionCancelled' });
      return;
    }
    const host = await this.promptOptional('Proxmox host (IP or hostname)', status.host);
    if (host === null) {
      return;
    }
    const user = await this.promptOptional('Proxmox user (e.g. root@pam)', status.user);
    if (user === null) {
      return;
    }
    const tokenName = await this.promptOptional('API token name', status.token_name);
    if (tokenName === null) {
      return;
    }
    const tokenValue = await this.promptOptional(
      status.configured ? 'API token value — empty to keep current' : 'API token value',
      '',
      true
    );
    if (tokenValue === null) {
      return;
    }
    const updates = { port: port.trim() };
    if (host) {
      updates.host = host;
    }
    if (user) {
      updates.user = user;
    }
    if (tokenName) {
      updates.token_name = tokenName;
    }
    if (tokenValue) {
      updates.token_value = tokenValue;
    }
    const script = path.join(root, 'scripts', 'proxmox_setup.py');
    const { stdout, stderr } = await runWithInput(
      'python3',
      [script],
      JSON.stringify(updates),
      { cwd: root }
    );
    if (stdout) {
      this.output.appendLine(stdout.trim());
    }
    if (stderr) {
      this.output.appendLine(stderr.trim());
    }
    this.post({
      type: 'notice',
      message: 'Proxmox config saved (mode 600). Enable/Repair or restart the chat server to apply it.',
    });
    await this.postData();
  }

  async setupKubernetes(id) {
    const root = findRepo();
    const item = this.mcpEntry(id);
    if (!root || !item) {
      throw new Error('open-coDEV repository not found; set openCodev.repoPath');
    }
    const defaultPath = path.join(os.homedir(), '.kube', 'config');
    const defaultUri = fs.existsSync(defaultPath)
      ? vscode.Uri.file(defaultPath)
      : vscode.Uri.file(os.homedir());
    const chosen = await vscode.window.showOpenDialog({
      canSelectFiles: true,
      canSelectFolders: false,
      canSelectMany: false,
      defaultUri,
      openLabel: 'Use kubeconfig',
    });
    if (!chosen || !chosen.length) {
      this.post({ type: 'actionCancelled' });
      return;
    }
    const kubeconfig = chosen[0].fsPath;
    const script = path.join(root, 'scripts', 'secrets.py');
    const { stdout, stderr } = await runWithInput(
      'python3',
      [script, 'set', 'KUBECONFIG', '--stdin'],
      `${kubeconfig}\n`,
      { cwd: root }
    );
    if (stdout) {
      this.output.appendLine(stdout.trim());
    }
    if (stderr) {
      this.output.appendLine(stderr.trim());
    }
    this.post({
      type: 'notice',
      message: 'KUBECONFIG saved in secrets.env (mode 600). Enable/Repair Kubernetes after providing a node.',
    });
    await this.postData();
  }

  async removeSkill(id, forget = false) {
    const root = findRepo();
    const item = this.skillEntry(id);
    if (!root || !item) {
      throw new Error('open-coDEV repository not found; set openCodev.repoPath');
    }
    const status = this.skillsStatus().find((entry) => entry.id === id) || item;
    let question = `Remove ${item.name}? This removes the skill directories listed in the lock for this catalog entry. User-added skills are untouched.`;
    if (item.imported) {
      question = forget
        ? `Forget ${item.name}? Its card disappears; import it again from ${item.repo} to get it back.`
        : `Remove ${item.name}? The card stays, so you can install it again. Forget also removes the card.`;
    }
    const buttons = forget ? ['Forget'] : item.imported ? ['Remove', 'Forget'] : ['Remove'];
    const answer = await vscode.window.showWarningMessage(question, { modal: true }, ...buttons);
    if (!buttons.includes(answer)) {
      this.post({ type: 'actionCancelled' });
      return;
    }
    const dest = path.join(os.homedir(), '.config', 'opencode', 'skills');
    const lock = path.join(os.homedir(), '.config', 'opencode', 'skills.lock.json');
    const { stdout, stderr } = await runExec(
      'python3',
      [
        path.join(root, 'scripts', 'install_skills.py'),
        'remove',
        '--ids',
        id,
        '--dest',
        dest,
        '--lock',
        lock,
        ...(answer === 'Forget' ? ['--forget'] : []),
      ],
      { cwd: root, timeout: 60000 }
    );
    if (stdout) {
      this.output.appendLine(stdout.trim());
    }
    if (stderr) {
      this.output.appendLine(stderr.trim());
    }
    this.post({
      type: 'notice',
      message:
        answer === 'Forget'
          ? `${item.name}: import forgotten.`
          : `${item.name}: removed ${status.installedCount || 0} skill(s) from the lock.`,
    });
    await this.postData();
  }

  async promptSecret(name) {
    const value = await vscode.window.showInputBox({
      prompt: `Value for ${name}`,
      password: true,
      ignoreFocusOut: true,
      validateInput: (input) => (input && input.trim() ? undefined : 'Value cannot be empty'),
    });
    if (value === undefined) {
      this.post({ type: 'actionCancelled' });
      return undefined;
    }
    return value.trim();
  }

  async writeSecret(root, name, value) {
    const script = path.join(root, 'scripts', 'secrets.py');
    await runWithInput(
      'python3',
      [script, 'set', name, '--stdin'],
      `${value}\n`,
      { cwd: root }
    );
  }

  // Runs scripts/mcp_import.py. The input goes through stdin: pasted JSON can
  // hold tokens, and arguments are visible to other programs and in errors.
  async runMcpImport(args, input = '') {
    const root = findRepo();
    if (!root) {
      throw new Error('open-coDEV repository not found; set openCodev.repoPath');
    }
    try {
      const script = path.join(root, 'scripts', 'mcp_import.py');
      const { stdout } = await runWithInput('python3', [script, ...args], input, {
        cwd: root,
        timeout: 30000,
      });
      return stdout;
    } catch (error) {
      throw new Error(errorText(error).replace(/^error: /gm, ''));
    }
  }

  async importMcp() {
    const source = await vscode.window.showInputBox({
      title: 'Import MCP server',
      prompt:
        'GitHub repo, "mcpServers" JSON from a README, URL of a remote server, or command (npx, uvx, docker)',
      placeHolder: 'owner/repo',
      ignoreFocusOut: true,
    });
    if (!source || !source.trim()) {
      this.post({ type: 'actionCancelled' });
      return;
    }
    const preview = async (args) =>
      JSON.parse(await this.runMcpImport(['import', '-', '--json', ...args], source));
    const data = await preview([]);
    for (const item of data.refused) {
      this.output.appendLine(`MCP import refused: ${item.id}: ${item.error}`);
    }
    if (!data.servers.length) {
      const reasons = data.refused.slice(0, 3).map((item) => `${item.id}: ${item.error}`);
      throw new Error(`No MCP server can be imported. ${reasons.join('; ')}`);
    }
    // One at a time: each is a program to look at, with its own settings.
    let server = data.servers[0];
    if (data.servers.length > 1) {
      const picked = await vscode.window.showQuickPick(
        data.servers.map((item) => ({
          label: item.id,
          description: item.type,
          detail: item.target,
          server: item,
        })),
        { title: 'Import MCP server', placeHolder: 'Choose the server', ignoreFocusOut: true }
      );
      if (!picked) {
        this.post({ type: 'actionCancelled' });
        return;
      }
      server = picked.server;
    }
    // The key tells apart the variants of one server (npx, docker, remote).
    const args = ['--select', server.key, '--name', server.id];
    if (server.taken) {
      const name = await vscode.window.showInputBox({
        title: 'Import MCP server',
        prompt: `"${server.id}" is already there. Choose another name`,
        value: `${server.id}-2`,
        ignoreFocusOut: true,
        validateInput: (value) =>
          /^[a-z0-9]+(-[a-z0-9]+)*$/.test(value) && value.length <= 40
            ? undefined
            : 'Lowercase letters, digits, and hyphens',
      });
      if (!name) {
        this.post({ type: 'actionCancelled' });
        return;
      }
      args[3] = name;
      server = (await preview(args)).servers[0];
      if (server.taken) {
        throw new Error(`"${name}" is already there too.`);
      }
    }
    const answer = await vscode.window.showWarningMessage(
      `Import the MCP server ${server.id}?`,
      {
        modal: true,
        detail: [
          mcpPreview(server),
          server.type === 'local'
            ? 'It is a program that runs as you: import it only if you trust its author.'
            : 'The agent sends it data and follows what it returns: import it only if you trust it.',
        ].join('\n\n'),
      },
      'Import and enable',
      'Import'
    );
    if (answer !== 'Import and enable' && answer !== 'Import') {
      this.post({ type: 'actionCancelled' });
      return;
    }
    const output = await this.runMcpImport(
      ['import', '-', '--yes', '--expect', server.digest, ...args],
      source
    );
    this.output.appendLine(output.trim());
    await this.postData();
    if (answer === 'Import and enable') {
      await this.enableMcp(server.id);
      return;
    }
    this.post({ type: 'notice', message: `${server.id}: imported. Enable it from its card.` });
  }

  async mcpFields(id) {
    return JSON.parse(await this.runMcpImport(['config', id, '--json']));
  }

  // Asks for one value; returns undefined when the user cancels.
  async promptMcpField(id, field, hint = '') {
    const value = await vscode.window.showInputBox({
      title: `${id}: ${field.label}`,
      prompt: `Value for ${field.label}${hint}`,
      value: field.secret ? '' : field.value || '',
      password: Boolean(field.secret),
      ignoreFocusOut: true,
    });
    if (value === undefined) {
      return undefined;
    }
    if (value.trim()) {
      await this.runMcpImport(['config', id, '--set', field.key], value);
    }
    return value.trim();
  }

  async configureMcp(id) {
    const item = this.mcpEntry(id);
    if (!item) {
      throw new Error(`unknown MCP server: ${id}`);
    }
    if (id === 'filesystem') {
      return this.configureFolders();
    }
    if (id === 'browser') {
      return this.configureBrowser();
    }
    let changed = false;
    for (;;) {
      const fields = await this.mcpFields(id);
      const kind = item.type === 'remote' ? 'header' : 'env';
      const add = { label: `$(add) Add ${kind === 'env' ? 'a variable' : 'a header'}…`, add: true };
      const picked = await vscode.window.showQuickPick(
        [
          ...fields.map((field) => ({
            label: field.label,
            description: field.secret
              ? field.set
                ? 'secret, set'
                : 'secret, not set'
              : field.value || 'not set',
            field,
          })),
          add,
        ],
        {
          title: `Configure ${item.name}`,
          placeHolder: changed ? 'Saved. Choose another setting, or Esc to finish' : 'Choose a setting',
          ignoreFocusOut: true,
        }
      );
      if (!picked) {
        break;
      }
      if (picked.add) {
        const name = await vscode.window.showInputBox({
          title: `${id}: new ${kind === 'env' ? 'variable' : 'header'}`,
          prompt: 'Name',
          ignoreFocusOut: true,
        });
        if (name && name.trim()) {
          // Hidden: the name does not tell for sure whether the value is a secret.
          const field = { key: `${kind}:${name.trim()}`, label: name.trim(), secret: true };
          changed = Boolean(await this.promptMcpField(id, field)) || changed;
        }
        continue;
      }
      const { field } = picked;
      if (field.removable) {
        const remove = 'Remove';
        const action = await vscode.window.showQuickPick([field.set ? 'Change' : 'Set', remove], {
          title: `${id}: ${field.label}`,
          ignoreFocusOut: true,
        });
        if (!action) {
          continue;
        }
        if (action === remove) {
          await this.runMcpImport(['config', id, '--unset', field.key]);
          changed = true;
          continue;
        }
      }
      changed = Boolean(await this.promptMcpField(id, field)) || changed;
    }
    if (!changed) {
      this.post({ type: 'actionCancelled' });
      return;
    }
    if (readManagedMcp()[id]) {
      await this.applyMcp(item);
      return;
    }
    this.post({ type: 'notice', message: `${item.name}: saved. Enable it to use it.` });
    await this.postData();
  }

  async configureFolders() {
    const root = findRepo();
    const name = 'OPENCODE_MCP_FS_DIRS';
    const status = (await this.mcpStatus()).find((entry) => entry.id === 'filesystem') || {};
    let folders = ((status.settings && status.settings.folders) || '').split(':').filter(Boolean);
    const before = folders.join(':');
    for (;;) {
      const add = { label: '$(add) Add folders…', add: true };
      const picked = await vscode.window.showQuickPick(
        [...folders.map((folder) => ({ label: folder, description: 'click to remove' })), add],
        {
          title: 'Folders the agent can write to',
          placeHolder: 'The open workspace and /tmp are always included. Esc to finish',
          ignoreFocusOut: true,
        }
      );
      if (!picked) {
        break;
      }
      if (!picked.add) {
        folders = folders.filter((folder) => folder !== picked.label);
        continue;
      }
      const chosen = await vscode.window.showOpenDialog({
        canSelectFiles: false,
        canSelectFolders: true,
        canSelectMany: true,
        defaultUri: vscode.Uri.file(os.homedir()),
        openLabel: 'Allow writing here',
      });
      for (const uri of chosen || []) {
        if (uri.fsPath.includes(':')) {
          throw new Error(`folders with ":" in the name are not supported: ${uri.fsPath}`);
        }
        if (!folders.includes(uri.fsPath)) {
          folders.push(uri.fsPath);
        }
      }
    }
    if (folders.join(':') === before) {
      this.post({ type: 'actionCancelled' });
      return;
    }
    if (folders.length) {
      await this.writeSecret(root, name, folders.join(':'));
    } else {
      await runExec('python3', [path.join(root, 'scripts', 'secrets.py'), 'unset', name], {
        cwd: root,
      });
    }
    this.post({
      type: 'notice',
      message: 'Filesystem folders saved. Restart the chat server (Srv off, then ↻) to apply them.',
    });
    await this.postData();
  }

  async configureBrowser() {
    const item = this.mcpEntry('browser');
    const status = (await this.mcpStatus()).find((entry) => entry.id === 'browser') || {};
    const current = (status.settings && status.settings.browser) || 'chromium';
    const picked = await vscode.window.showQuickPick(
      ['chromium', 'firefox', 'webkit'].map((label) => ({
        label,
        description: label === current ? 'current' : '',
      })),
      {
        title: 'Browser',
        placeHolder: 'Enables the MCP with this browser; Playwright downloads it if missing',
        ignoreFocusOut: true,
      }
    );
    if (!picked) {
      this.post({ type: 'actionCancelled' });
      return;
    }
    await this.applyMcp(item, picked.label);
  }

  async forgetMcp(id) {
    const item = this.mcpEntry(id);
    if (!item || !item.imported) {
      throw new Error(`not an imported MCP server: ${id}`);
    }
    const answer = await vscode.window.showWarningMessage(
      `Forget ${item.name}? Its card, settings, and saved tokens are deleted.`,
      { modal: true },
      'Forget'
    );
    if (answer !== 'Forget') {
      this.post({ type: 'actionCancelled' });
      return;
    }
    if (readManagedMcp()[id]) {
      await this.disableMcp(id);
    }
    await this.runMcpImport(['forget', id]);
    this.post({ type: 'notice', message: `${item.name}: forgotten.` });
    await this.postData();
  }

  async signInMcp(id) {
    if (!this.mcpEntry(id)) {
      throw new Error(`unknown MCP server: ${id}`);
    }
    const terminal = vscode.window.createTerminal({ name: `Sign in: ${id}` });
    terminal.show();
    terminal.sendText(`opencode mcp auth ${id}`);
    this.post({
      type: 'notice',
      message: 'Finish the sign-in from the terminal, then press ↻ here.',
    });
  }

  async openMcpConfig() {
    const file = path.join(os.homedir(), '.config', 'opencode', 'opencode.jsonc');
    await vscode.window.showTextDocument(vscode.Uri.file(file));
    this.post({ type: 'actionCancelled' });
  }

  async enableMcp(id) {
    const root = findRepo();
    const item = this.mcpEntry(id);
    if (!root || !item) {
      throw new Error('open-coDEV repository not found; set openCodev.repoPath');
    }
    if (item.imported) {
      for (const field of (await this.mcpFields(id)).filter((entry) => !entry.set)) {
        const hint = ' (empty to fill it in later)';
        if ((await this.promptMcpField(id, field, hint)) === undefined) {
          break;
        }
      }
      await this.applyMcp(item);
      return;
    }
    const status = (await this.mcpStatus()).find((entry) => entry.id === id) || item;
    for (const secret of status.requiredSecrets || []) {
      const rejected =
        !this.savedSecrets.has(secret) &&
        (status.disabledReason || []).some((reason) =>
          String(reason).startsWith(`${secret} (`)
        );
      const missing = (status.missing || []).includes(secret);
      if (missing || rejected) {
        const value = await this.promptSecret(secret);
        if (value === undefined) {
          return;
        }
        await this.writeSecret(root, secret, value);
      }
    }
    for (const secret of status.requiredSecrets || []) {
      this.savedSecrets.delete(secret);
    }
    // Repair keeps the browser chosen in Configure.
    await this.applyMcp(item, (status.settings && status.settings.browser) || '');
  }

  // Writes the server to opencode.jsonc, with its prerequisites.
  async applyMcp(item, browser = '') {
    const root = findRepo();
    const script = path.join(root, 'install.sh');
    const { stdout, stderr } = await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: `open-coDEV: applying ${item.name}`,
        cancellable: false,
      },
      () =>
        runExec(
          'bash',
          [
            script,
            '--mcp-only',
            '--with-mcp',
            item.id,
            '--non-interactive',
            ...(browser ? ['--browser', browser] : []),
          ],
          { cwd: root, timeout: 15 * 60 * 1000 }
        )
    );
    if (stdout) {
      this.output.appendLine(stdout.trim());
    }
    if (stderr) {
      this.output.appendLine(stderr.trim());
    }
    const disabledMatch = stdout.match(
      /: configured but disabled \(missing: ([^)]+)\)/
    );
    const message = disabledMatch
      ? `${item.name}: configured but disabled (${disabledMatch[1]}). See the card for details.`
      : `${item.name}: MCP config updated. Restart the chat server (Srv off, then ↻) to load it.`;
    this.post({ type: 'notice', message });
    await this.postData();
  }

  async disableMcp(id) {
    const root = findRepo();
    const item = this.mcpEntry(id);
    if (!root || !item) {
      throw new Error('open-coDEV repository not found; set openCodev.repoPath');
    }
    const script = path.join(root, 'install.sh');
    const { stdout, stderr } = await runExec(
      'bash',
      [script, '--mcp-only', '--without-mcp', id, '--non-interactive'],
      { cwd: root, timeout: 60000 }
    );
    if (stdout) {
      this.output.appendLine(stdout.trim());
    }
    if (stderr) {
      this.output.appendLine(stderr.trim());
    }
    this.post({
      type: 'notice',
      message: `${item.name}: MCP config removed. Restart the chat server (Srv off, then ↻) to unload it.`,
    });
    await this.postData();
  }

  async setSecret(id, secret) {
    const root = findRepo();
    const item = this.mcpEntry(id);
    if (!root || !item) {
      throw new Error('open-coDEV repository not found; set openCodev.repoPath');
    }
    const status = (await this.mcpStatus()).find((entry) => entry.id === id) || item;
    const action = (status.secretActions || []).find((entry) => entry.name === secret);
    if (!action) {
      throw new Error(`unknown secret for ${id}: ${secret}`);
    }
    const value = await this.promptSecret(secret);
    if (value === undefined) {
      return;
    }
    await this.writeSecret(root, secret, value);
    this.savedSecrets.add(secret);
    this.post({
      type: 'notice',
      message: `${secret} saved through the secrets helper. Click Enable/Repair to apply it.`,
    });
    await this.postData();
  }

  appendUpdateOutput(result) {
    const stdout = (result && result.stdout) || '';
    const stderr = (result && result.stderr) || '';
    if (stdout.trim()) {
      this.output.appendLine(stripFinalNewline(stdout));
    }
    if (stderr.trim()) {
      this.output.appendLine(stripFinalNewline(stderr));
    }
    if (
      !stdout.trim() &&
      !stderr.trim() &&
      result &&
      result.error &&
      result.error.message
    ) {
      this.output.appendLine(String(result.error.message));
    }
  }

  selfUpdateFailed(result, retry) {
    this.appendUpdateOutput(result);
    const reason = updateFailureReason(result);
    this.post({ type: 'notice', kind: 'error', message: reason, self: true });
    Promise.resolve(vscode.window.showErrorMessage(reason, 'Retry', 'Show output'))
      .then((choice) => {
        if (choice === 'Show output') {
          this.output.show(true);
        } else if (choice === 'Retry') {
          setTimeout(retry, 0);
        }
      })
      .catch(() => {});
  }

  retrySelfUpdate(root, extra) {
    if (this.updatingSelf) {
      return;
    }
    this.updatingSelf = true;
    this.post({ type: 'selfUpdateBusy', busy: true });
    Promise.resolve()
      .then(() => this.runSelfInstall(root, extra))
      .catch((error) => {
        const message = error instanceof Error ? error.message : String(error);
        this.output.appendLine(`error: ${message}`);
        this.post({ type: 'actionError', message, self: true });
      })
      .finally(() => {
        this.updatingSelf = false;
      });
  }

  async chooseChannel() {
    const root = findRepo();
    if (!root || this.updatingSelf) {
      return;
    }
    const current = readChannel(root);
    const picked = await vscode.window.showQuickPick(
      [
        { label: 'stable', detail: 'Updates only when a release is published.' },
        { label: 'latest', detail: 'Every change, as soon as it is ready.' },
      ].map((item) => ({ ...item, description: item.label === current ? 'current' : '' })),
      { title: 'open-coDEV updates' }
    );
    if (!picked || picked.label === current || this.updatingSelf) {
      return;
    }
    const answer = await vscode.window.showWarningMessage(
      `Change to ${picked.label}?`,
      {
        modal: true,
        detail:
          picked.label === 'stable'
            ? 'Installs the last release. It can be older than what you have now.'
            : 'Installs the latest changes.',
      },
      'Change'
    );
    if (answer !== 'Change' || this.updatingSelf) {
      return;
    }
    this.updatingSelf = true;
    this.post({ type: 'selfUpdateBusy', busy: true });
    try {
      await this.runSelfInstall(root, ['--channel', picked.label]);
    } finally {
      this.updatingSelf = false;
    }
  }

  async runSelfInstall(root, extra = []) {
    const channel = readChannel(root);
    const result = await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: 'Updating open-coDEV',
        cancellable: false,
      },
      () => runUpdateScript(root, [...extra, '--non-interactive'], 30 * 60 * 1000)
    );
    if (readChannel(root) !== channel) {
      // What was found belongs to the other channel. Not installed: look again soon.
      writeUpdateCheck(result.code === 0 ? { checkedAt: Date.now() } : {});
      this.showUpdate();
      await this.postData();
    }
    if (result.code !== 0) {
      this.selfUpdateFailed(result, () => this.retrySelfUpdate(root, extra));
      return;
    }
    this.appendUpdateOutput(result);
    this.showUpdate();
    const message =
      'open-coDEV updated. Close and reopen all editor windows: reloading is not enough.';
    this.post({ type: 'notice', kind: 'info', message, self: true });
    Promise.resolve(vscode.window.showInformationMessage(message)).catch(() => {});
  }

  // Status bar and Shop icon. They go away once that version is installed.
  showUpdate() {
    const { found } = readUpdateCheck();
    const wanted = vscode.workspace.getConfiguration('openCodev').get('checkForUpdates') !== false;
    const show = Boolean(
      wanted &&
        found &&
        Array.isArray(found.titles) &&
        found.latest !== installedCommit() &&
        found.installed === installedCommit() // else: updated from a terminal meanwhile
    );
    const detail = show ? ['open-coDEV: update available', updateSummary(found), ...found.titles] : [];
    if (show) {
      this.updateItem.text = '$(arrow-circle-up) open-coDEV';
      this.updateItem.tooltip = detail.join('\n');
      this.updateItem.show();
    } else {
      this.updateItem.hide();
    }
    if (this.view) {
      const value = (!found?.release && found?.count) || 1;
      this.view.badge = show ? { value, tooltip: detail[0] } : undefined;
    }
    this.post({
      type: 'update',
      update: show
        ? { count: found.count, release: found.release, summary: detail[1], titles: found.titles }
        : null,
    });
    return show;
  }

  // Called when the editor opens or gets the focus: no timer, nothing while it is not used.
  async lookForUpdate() {
    this.showUpdate();
    if (vscode.workspace.getConfiguration('openCodev').get('checkForUpdates') === false) {
      return;
    }
    const last = readUpdateCheck();
    const age = Date.now() - Number(last.checkedAt || 0);
    if (this.checkingSelf || this.updatingSelf || (age >= 0 && age < UPDATE_CHECK_EVERY)) {
      return;
    }
    const root = findRepo();
    if (!root) {
      return;
    }
    this.checkingSelf = true;
    try {
      writeUpdateCheck({ ...last, checkedAt: Date.now() });
      // Never ask for a password: nobody pressed anything.
      const check = await runUpdateScript(root, ['--check'], 60 * 1000, {
        GIT_TERMINAL_PROMPT: '0',
        GCM_INTERACTIVE: 'never',
        GIT_ASKPASS: 'true',
        SSH_ASKPASS: 'true',
        GIT_SSH_COMMAND: 'ssh -o BatchMode=yes',
      });
      if (check.code !== 0 && check.code !== 1) {
        this.appendUpdateOutput(check);
        return;
      }
      const found = this.rememberUpdate(check.stdout);
      // Downloaded and not installed: maybe an update is running in a terminal.
      if (!this.showUpdate() || !found.count || found.latest === last.notified) {
        return;
      }
      writeUpdateCheck({ ...readUpdateCheck(), notified: found.latest });
      Promise.resolve(
        vscode.window.showInformationMessage(
          `open-coDEV: update available. ${updateSummary(found)}`,
          'See changes'
        )
      )
        .then((choice) => choice && this.startSelfUpdate())
        .catch(() => {});
    } catch (error) {
      this.output.appendLine(`update check: ${error instanceof Error ? error.message : error}`);
    } finally {
      this.checkingSelf = false;
    }
  }

  rememberUpdate(stdout) {
    const { available, ahead, ...found } = parseUpdateCheck(stdout);
    // Commits of your own, not installed: you know about them.
    const news = available && (found.count > 0 || ahead === 0);
    writeUpdateCheck({
      ...readUpdateCheck(),
      checkedAt: Date.now(),
      found: news ? { ...found, installed: installedCommit() } : undefined,
    });
    return found;
  }

  // From outside the Shop: status bar, notification, command.
  startSelfUpdate() {
    if (!this.updatingSelf) {
      this.post({ type: 'selfUpdateBusy', busy: true });
      this.updateSelf();
    }
  }

  // The Shop shows it; if it is closed, the editor does.
  tellSelf(message) {
    this.post(message);
    if (!this.view || this.view.visible === false) {
      const show =
        message.kind === 'info' ? 'showInformationMessage' : 'showErrorMessage';
      Promise.resolve(vscode.window[show](message.message)).catch(() => {});
    }
  }

  // checkOnly: the button turns into Update, the dialog comes when that is pressed.
  async updateSelf(checkOnly = false) {
    if (this.updatingSelf) {
      return;
    }
    this.updatingSelf = true;
    try {
      const root = findRepo();
      if (!root) {
        const message = 'open-coDEV repository not found; set openCodev.repoPath';
        this.output.appendLine(`error: ${message}`);
        this.tellSelf({ type: 'actionError', message, self: true });
        return;
      }
      while (this.checkingSelf) {
        // Two git fetch together can fail on a lock.
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      const check = await runUpdateScript(root, ['--check'], 2 * 60 * 1000);
      const stdout = check.stdout || '';
      if (check.code === 0 || check.code === 1) {
        this.rememberUpdate(stdout);
        this.showUpdate();
      }
      if (
        (check.code === 0 || check.code === 1) &&
        stdout.split(/\r?\n/).includes('working tree: dirty')
      ) {
        this.appendUpdateOutput(check);
        this.tellSelf({
          type: 'notice',
          kind: 'error',
          message:
            'Local changes in tracked files: commit or stash them before updating open-coDEV.',
          self: true,
        });
        return;
      }
      if (check.code === 0) {
        this.appendUpdateOutput(check);
        this.tellSelf({
          type: 'notice',
          kind: 'info',
          message: 'open-coDEV is up to date.',
          self: true,
        });
        return;
      }
      if (check.code !== 1 || !stdout.split(/\r?\n/).includes('update available')) {
        // Nothing was confirmed yet: start again from the check.
        this.selfUpdateFailed(check, () => {
          this.post({ type: 'selfUpdateBusy', busy: true });
          this.updateSelf(checkOnly);
        });
        return;
      }
      this.appendUpdateOutput(check);
      if (checkOnly && this.showUpdate()) {
        this.post({ type: 'actionCancelled', self: true });
        return;
      }
      const found = parseUpdateCheck(stdout);
      const detail = [updateSummary(found), ...found.titles].join('\n');
      const answer = await vscode.window.showWarningMessage(
        'Update open-coDEV?',
        { modal: true, detail },
        'Update'
      );
      if (answer !== 'Update') {
        this.post({ type: 'actionCancelled', self: true });
        return;
      }
      await this.runSelfInstall(root);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.output.appendLine(`error: ${message}`);
      this.tellSelf({ type: 'actionError', message, self: true });
    } finally {
      this.updatingSelf = false;
    }
  }

  refresh() {
    this.postData();
  }
}

function activate(context) {
  const provider = new ShopProvider(context);
  context.subscriptions.push(provider.output);
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider('openCodev.shop', provider, {
      webviewOptions: { retainContextWhenHidden: true },
    })
  );
  context.subscriptions.push(
    vscode.commands.registerCommand('openCodev.openShop', async () => {
      await vscode.commands.executeCommand('workbench.view.extension.openCodev');
    })
  );
  context.subscriptions.push(
    vscode.commands.registerCommand('openCodev.update', () => provider.startSelfUpdate())
  );
  context.subscriptions.push(provider.updateItem);
  context.subscriptions.push(
    vscode.window.onDidChangeWindowState((state) => {
      if (state.focused) {
        provider.lookForUpdate();
      }
    })
  );
  if (vscode.window.state.focused) {
    provider.lookForUpdate();
  }
  context.subscriptions.push(
    vscode.commands.registerCommand('openCodev.refresh', () => provider.refresh())
  );
  context.subscriptions.push(
    vscode.commands.registerCommand('openCodev.openPath', () => openPath())
  );
}

function deactivate() {}

module.exports = { activate, deactivate };
