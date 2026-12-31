'use strict';
const { app, BrowserWindow, dialog, ipcMain, Menu, protocol, session, shell } = require('electron');
const { createHash, randomUUID } = require('crypto');
const fs = require('fs');
const path = require('path');
const { AGENTS, setAccounts, signIn } = require('./agents');
const { Session } = require('./session');
const { Store, DEFAULTS } = require('./store');

const ORIGIN = 'app://ui';
const UI = path.join(__dirname, '..', 'ui');
const THREE = path.join(__dirname, '..', 'node_modules', 'three');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.glb': 'model/gltf-binary', '.vrm': 'model/gltf-binary' };

protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }]);
if (!app.requestSingleInstanceLock()) app.quit();

let win = null, store = null;
const sessions = new Map();

function toWindow(event) { if (win && !win.isDestroyed()) win.webContents.send('event', event); }

function addSession(chat) {
  const s = new Session(chat, () => store.settings, (e) => {
    toWindow(e);
    if (e.type === 'chat' && e.chat.phase === 'waiting' && win && !win.isFocused()) win.flashFrame(true);
  }, () => store.save(chat));
  sessions.set(chat.id, s);
  return s;
}

/** The page's own files, three.js and the one model the user picked. Nothing else on the disk can be read from the page. */
async function serve(request) {
  const url = new URL(request.url), name = decodeURIComponent(url.pathname);
  let file;
  if (url.host !== 'ui') return new Response('', { status: 404 });
  if (name === '/model') file = store.settings.modelFile;
  else {
    const [root, rel] = name.startsWith('/three/') ? [THREE, name.slice(7)] : [UI, name === '/' ? 'index.html' : name.slice(1)];
    file = path.join(root, rel);
    if (!file.startsWith(root + path.sep)) return new Response('', { status: 404 });
  }
  let body;
  try { body = await fs.promises.readFile(file); } catch { return new Response('', { status: 404 }); }
  const headers = { 'content-type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store' };
  if (file.endsWith('index.html')) {
    const map = /<script type="importmap">([\s\S]*?)<\/script>/.exec(body.toString('utf8'))[1];
    const hash = createHash('sha256').update(map).digest('base64');
    headers['content-security-policy'] = `default-src 'none'; script-src 'self' 'sha256-${hash}'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self' blob: data:; base-uri 'none'; form-action 'none'`;
  }
  return new Response(body, { headers });
}

function openWindow() {
  win = new BrowserWindow({
    width: 1240, height: 800, minWidth: 720, minHeight: 480, backgroundColor: '#17151f', title: 'Workspace Assistant',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.on('focus', () => win.flashFrame(false));
  win.on('closed', () => { win = null; });
  win.loadURL(`${ORIGIN}/`);
}

const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
function get(id) { const s = sessions.get(id); if (!s) throw new Error('This chat no longer exists.'); return s; }

const api = {
  state() {
    return {
      settings: store.settings, platform: process.platform, version: app.getVersion(),
      agents: Object.entries(AGENTS).map(([id, a]) => ({ id, name: a.name })),
      chats: [...sessions.values()].map((s) => s.meta()),
    };
  },
  items: (id) => get(id).chat.items,
  newChat(folder) {
    if (!store.settings.folders.includes(folder)) throw new Error('Add this folder first.');
    const chat = { id: randomUUID(), title: 'New chat', folder, agent: store.settings.agent, model: '', auto: false, session: null, tokens: 0, updated: Date.now(), items: [] };
    const s = addSession(chat);
    s.changed();
    return s.meta();
  },
  send(id, t) { get(id).send(text(t, 500000)); },
  stop(id) { get(id).stop(); },
  answer(id, item, a) {
    const answers = a?.answers && typeof a.answers === 'object'
      ? Object.fromEntries(Object.entries(a.answers).map(([k, v]) => [k, text(v, 5000)])) : undefined;
    get(id).answer(item, { allow: a?.allow === true, always: a?.always === true, answers });
  },
  set(id, key, value) {
    const good = { title: () => text(value, 100).trim(), agent: () => Object.hasOwn(AGENTS, value), model: () => typeof value === 'string' && value.length < 200, auto: () => typeof value === 'boolean' };
    if (Object.hasOwn(good, key) && good[key]()) get(id).set(key, value);
  },
  async removeChat(id) {
    const s = get(id);
    s.close(); store.forget(id); sessions.delete(id);
    await shell.trashItem(store.file(id)).catch(() => {}); // a new chat may not be on the disk yet
    toWindow({ type: 'gone', id });
  },
  async addFolder() {
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'], title: 'Choose a project folder' });
    const f = r.filePaths[0];
    if (f && !store.settings.folders.includes(f)) store.saveSettings({ ...store.settings, folders: [...store.settings.folders, f] });
    return store.settings;
  },
  /** Takes the folder off the list. Its files and chats stay. */
  dropFolder(f) { store.saveSettings({ ...store.settings, folders: store.settings.folders.filter((x) => x !== f) }); return store.settings; },
  async signIn(agent) {
    if (!Object.hasOwn(AGENTS, agent)) return;
    const script = signIn(agent), problem = script && await shell.openPath(script);
    if (problem) throw new Error(`The terminal could not be opened: ${problem}`);
  },
  async pickModel() {
    const r = await dialog.showOpenDialog(win, { properties: ['openFile'], title: 'Choose your own 3D model', filters: [{ name: '3D model', extensions: ['glb', 'vrm'] }] });
    if (r.filePaths[0]) store.saveSettings({ ...store.settings, modelFile: r.filePaths[0] });
    return store.settings;
  },
  settings(s) {
    const next = { ...store.settings };
    for (const k of ['theme', 'accent', 'name', 'personality', 'agent', 'claudeOnly', 'room']) {
      if (typeof s?.[k] === typeof DEFAULTS[k]) next[k] = typeof s[k] === 'string' ? s[k].slice(0, 4000) : s[k];
    }
    if (!['system', 'light', 'dark'].includes(next.theme)) next.theme = DEFAULTS.theme;
    if (!/^#[0-9a-f]{6}$/i.test(next.accent)) next.accent = DEFAULTS.accent;
    if (!Object.hasOwn(AGENTS, next.agent)) next.agent = DEFAULTS.agent;
    if (s?.modelFile === '') next.modelFile = ''; // back to the built-in character
    store.saveSettings(next);
    return next;
  },
};

ipcMain.handle('call', async (e, name, ...args) => {
  if (!e.senderFrame || !e.senderFrame.url.startsWith(`${ORIGIN}/`)) throw new Error('Refused');
  if (!Object.hasOwn(api, name)) throw new Error('Unknown request');
  try { return { ok: await api[name](...args) }; } catch (err) { return { error: err.message }; }
});

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (!win && store) openWindow(); });
app.on('before-quit', () => { for (const s of sessions.values()) { if (s.phase === 'working' || s.phase === 'waiting') s.settle(); s.close(); store.saveNow(s.chat); } });

app.whenReady().then(() => {
  store = new Store(app.getPath('userData'));
  setAccounts(path.join(app.getPath('userData'), 'accounts'));
  for (const c of store.chats()) if (Object.hasOwn(AGENTS, c.agent)) addSession(c);
  protocol.handle('app', serve);
  session.defaultSession.setPermissionRequestHandler((_w, _p, answer) => answer(false));
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
  openWindow();
});
