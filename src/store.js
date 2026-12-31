'use strict';
// Settings and chats as JSON files in the app's own data folder. Nothing leaves the computer from here.
const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  theme: 'system', accent: '#7c5cff', name: 'Pico', personality: 'Calm, friendly and to the point.',
  agent: 'claude', claudeOnly: '', room: true, modelFile: '', folders: [],
};

class Store {
  constructor(dir) {
    this.dir = dir; this.chatDir = path.join(dir, 'chats'); this.timers = new Map();
    fs.mkdirSync(this.chatDir, { recursive: true });
    this.settings = { ...DEFAULTS, ...(this.read(path.join(dir, 'settings.json')) || {}) };
  }
  read(f) {
    let text;
    try { text = fs.readFileSync(f, 'utf8'); } catch { return null; }
    try { return JSON.parse(text); } catch { fs.renameSync(f, `${f}.broken`); return null; } // keep it for a look, start clean
  }
  write(f, o) { fs.writeFileSync(`${f}.new`, JSON.stringify(o)); fs.renameSync(`${f}.new`, f); }

  saveSettings(s) { this.settings = s; this.write(path.join(this.dir, 'settings.json'), s); }
  file(id) { return path.join(this.chatDir, `${id}.json`); }
  chats() {
    return fs.readdirSync(this.chatDir).filter((f) => f.endsWith('.json')).map((f) => this.read(path.join(this.chatDir, f)))
      .filter((c) => c && typeof c.id === 'string' && Array.isArray(c.items));
  }
  /** At most one write a second for each chat. */
  save(chat) {
    if (this.timers.has(chat.id)) return;
    this.timers.set(chat.id, setTimeout(() => this.saveNow(chat), 1000));
  }
  saveNow(chat) {
    this.forget(chat.id);
    try { this.write(this.file(chat.id), chat); } catch (e) { console.error('A chat could not be saved:', e.message); }
  }
  forget(id) { clearTimeout(this.timers.get(id)); this.timers.delete(id); }
}

module.exports = { Store, DEFAULTS };
