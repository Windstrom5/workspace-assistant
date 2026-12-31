'use strict';
// Which coding agents exist, where they are installed, and how to start them on Windows, macOS and Linux.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const win = process.platform === 'win32';

const AGENTS = {
  claude: {
    name: 'Claude Code', login: ['auth', 'login'],
    install: win ? 'irm https://claude.ai/install.ps1 | iex' : 'curl -fsSL https://claude.ai/install.sh | bash',
    models: [['', 'Default model'], ['opus', 'Opus'], ['sonnet', 'Sonnet'], ['haiku', 'Haiku']],
  },
  codex: { name: 'Codex', login: ['login'], install: 'npm install -g @openai/codex', models: [['', 'Default model']] },
  opencode: { name: 'OpenCode', login: ['auth', 'login'], install: 'npm install -g opencode-ai', models: [['', 'Default model']] },
  gemini: { name: 'Gemini CLI', login: [], install: 'npm install -g @google/gemini-cli', models: [['', 'Default model']] },
};

function pathKey(env) { return Object.keys(env).find((k) => k.toUpperCase() === 'PATH') || 'PATH'; }

/** Apps opened from the Dock or the Start menu often miss the folders a terminal has. */
function folders() {
  const home = os.homedir(), env = process.env;
  const out = [path.join(home, '.local', 'bin'), path.join(home, '.opencode', 'bin'), path.join(home, '.bun', 'bin')];
  if (win) {
    if (env.APPDATA) out.push(path.join(env.APPDATA, 'npm'));
    if (env.LOCALAPPDATA) out.push(path.join(env.LOCALAPPDATA, 'pnpm'));
    if (env.ProgramFiles) out.push(path.join(env.ProgramFiles, 'nodejs'));
  } else {
    out.push('/opt/homebrew/bin', '/usr/local/bin', path.join(home, '.npm-global', 'bin'));
    const nvm = path.join(home, '.nvm', 'versions', 'node');
    try {
      const all = fs.readdirSync(nvm).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      out.push(...all.map((v) => path.join(nvm, v, 'bin')));
    } catch { /* no nvm */ }
  }
  const own = (env[pathKey(env)] || '').split(path.delimiter).filter((p) => path.isAbsolute(p));
  return [...new Set([...out, ...own])];
}

function isFile(f) {
  try {
    if (!fs.statSync(f).isFile()) return false;
    if (!win) fs.accessSync(f, fs.constants.X_OK);
    return true;
  } catch { return false; }
}

function find(name) {
  const names = win ? [name + '.exe', name + '.cmd'] : [name];
  for (const d of folders()) for (const n of names) { const f = path.join(d, n); if (isFile(f)) return f; }
  return null;
}

/** The agent's program, or null. WA_CLAUDE and so on name a stand-in for tests. */
function locate(agent) {
  const other = process.env['WA_' + agent.toUpperCase()];
  return other === undefined ? find(agent) : other || null;
}

/** The script or program behind an npm .cmd file. Running it directly avoids cmd.exe and its quoting rules. */
function shimTarget(text) {
  const m = /"%(?:~dp0|dp0%)\\([^"]+)"\s+%\*/i.exec(text);
  return m ? m[1] : null;
}

function program(file) {
  const viaNode = (script) => {
    const node = find('node');
    if (!node) throw new Error('Node.js is needed to start this agent, and it was not found.');
    return { cmd: node, args: [script] };
  };
  if (/\.(js|mjs|cjs)$/i.test(file)) return viaNode(file);
  if (!/\.cmd$/i.test(file)) return { cmd: file, args: [] };
  const target = shimTarget(fs.readFileSync(file, 'utf8'));
  if (!target) throw new Error(`Could not read how ${path.basename(file)} starts.`);
  const full = path.resolve(path.dirname(file), ...target.split('\\'));
  return /\.exe$/i.test(full) ? { cmd: full, args: [] } : viaNode(full);
}

// The app keeps its own sign-in for each agent. It never uses, copies or changes the one the user has in a terminal.
let accounts = null;
function setAccounts(dir) { accounts = dir; }

/** Where this agent keeps the app's own sign-in and settings. */
function accountEnv(agent) {
  if (!accounts) return {};
  const dir = path.join(accounts, agent);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  switch (agent) {
    case 'claude': return { CLAUDE_CONFIG_DIR: dir };
    case 'codex': return { CODEX_HOME: dir };
    case 'gemini': return { GEMINI_CLI_HOME: dir };
    default: return { XDG_DATA_HOME: path.join(dir, 'data'), XDG_CONFIG_HOME: path.join(dir, 'config'), XDG_STATE_HOME: path.join(dir, 'state'), OPENCODE_DISABLE_CLAUDE_CODE: '1' };
  }
}

function environment(agent) {
  const env = { ...process.env };
  for (const k of Object.keys(env)) {
    if (/^(ELECTRON_|WA_)/i.test(k) || k === 'NODE_OPTIONS') delete env[k];
    else if (/^(ANTHROPIC|CLAUDE|OPENAI|CODEX|GEMINI|GOOGLE_|OPENCODE|OPENROUTER)/i.test(k)) delete env[k]; // keys and sign-ins from outside the app
  }
  Object.assign(env, accountEnv(agent));
  env[pathKey(env)] = folders().join(path.delimiter);
  return env;
}

/** Opens a terminal where the user signs in. The app never sees the password or the code. */
function signIn(agent) {
  const a = AGENTS[agent], file = locate(agent);
  if (!file) throw new Error(`${a.name} isn't installed. In a terminal: ${a.install}`);
  if (win) {
    // The name is found through PATH, so no path has to survive cmd.exe's quoting.
    spawn('cmd.exe', ['/d', '/c', 'start', 'cmd.exe', '/d', '/k', agent, ...a.login], { env: environment(agent), cwd: os.homedir(), windowsHide: true, stdio: 'ignore' }).unref();
    return null;
  }
  const quote = (s) => `'${s.replaceAll("'", "'\\''")}'`;
  const strip = 'for k in $(env | sed -nE "s/^((ANTHROPIC|CLAUDE|OPENAI|CODEX|GEMINI|GOOGLE_|OPENCODE|OPENROUTER)[A-Za-z0-9_]*)=.*/\\1/p"); do unset "$k"; done';
  const own = Object.entries(accountEnv(agent)).map(([k, v]) => `export ${k}=${quote(v)}`);
  const script = path.join(accounts, `sign-in-${agent}.command`);
  fs.writeFileSync(script, ['#!/bin/bash', strip, ...own, `export PATH=${quote(folders().join(path.delimiter))}`, 'cd ~', [quote(file), ...a.login].join(' '), ''].join('\n'), { mode: 0o700 });
  return script; // for the system to open in its terminal
}

/** The git config that belongs to a folder, also from inside a subfolder or a worktree. */
function gitConfig(folder) {
  for (let d = folder; ; d = path.dirname(d)) {
    const g = path.join(d, '.git');
    try {
      if (fs.statSync(g).isDirectory()) return fs.readFileSync(path.join(g, 'config'), 'utf8');
      const dir = path.resolve(d, fs.readFileSync(g, 'utf8').replace(/^gitdir:\s*/, '').trim());
      let common = dir;
      try { common = path.resolve(dir, fs.readFileSync(path.join(dir, 'commondir'), 'utf8').trim()); } catch { /* a submodule */ }
      return fs.readFileSync(path.join(common, 'config'), 'utf8');
    } catch { /* look one folder up */ }
    if (path.dirname(d) === d) return '';
  }
}

/** Why this agent may not work in this folder, or null. `words`: folders the user keeps for Claude Code. */
function refuses(agent, folder, words) {
  if (agent === 'claude') return null;
  const list = String(words || '').split(/[,\n]/).map((w) => w.trim().toLowerCase()).filter(Boolean);
  if (!list.length) return null;
  const text = (folder + '\n' + gitConfig(folder)).toLowerCase();
  const hit = list.find((w) => text.includes(w));
  return hit ? `This folder is kept for Claude Code (it matches "${hit}" in Settings).` : null;
}

module.exports = { AGENTS, win, locate, program, shimTarget, environment, setAccounts, signIn, refuses };
