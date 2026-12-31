'use strict';
// One chat: its messages, its agent process and what is going on right now.
const { randomUUID } = require('crypto');
const { AGENTS, locate, program, environment, refuses } = require('./agents');
const { Claude } = require('./claude');
const { Codex } = require('./codex');
const { Acp, openCodeRules } = require('./acp');

const LIMIT = 20000;
const short = (s) => (s.length > LIMIT ? `${s.slice(0, LIMIT)}\n… ${s.length - LIMIT} more characters` : s);

function instructions(s) {
  return [
    `You are ${s.name || 'the assistant'}, the assistant in a desktop app that shows this chat in a window.`,
    s.personality ? `Personality for chat replies only: ${s.personality}` : '',
    'Never let the personality cost clarity: facts, steps, numbers and warnings stay complete and exact.',
    'Anything that leaves this chat (code, comments, files, commit messages, texts for other people) stays neutral, without that personality.',
    'Reply in the language the user writes in.',
  ].filter(Boolean).join('\n');
}

class Session {
  /** `chat`: saved data. `settings()`: the current settings. `out(event)`: to the window. `save()`: keep the chat on disk. */
  constructor(chat, settings, out, save) {
    Object.assign(this, { chat, settings, out, save });
    this.phase = 'idle'; this.driver = null; this.models = []; this.byId = new Map(chat.items.map((i) => [i.id, i]));
    for (const i of chat.items) { // left over from a closed app
      if (i.kind === 'ask' && i.status === 'open') i.status = 'gone';
      if (i.kind === 'tool' && i.status === 'running') i.status = 'stopped';
    }
  }

  meta() {
    const { items, ...c } = this.chat;
    return { ...c, phase: this.phase, models: this.models.length ? [['', 'Default model'], ...this.models] : AGENTS[c.agent].models, empty: !items.length };
  }
  changed() { this.chat.updated = Date.now(); this.out({ type: 'chat', chat: this.meta() }); this.save(); }
  put(item) {
    if (!this.byId.has(item.id)) { this.chat.items.push(item); this.byId.set(item.id, item); }
    this.out({ type: 'item', chat: this.chat.id, item });
    this.save();
  }
  notice(text, bad) {
    if (bad && /No conversation found/i.test(text)) this.chat.session = null; // the next message starts a new one
    this.put({ id: randomUUID(), kind: 'notice', text, bad: !!bad });
  }
  /** A message sent during a turn starts another turn right after it. */
  goesOn() { if (this.phase !== 'waiting') this.setPhase('working'); }
  setPhase(p) { if (this.phase !== p) { this.phase = p; this.changed(); } }
  get asking() { return this.chat.items.some((i) => i.kind === 'ask' && i.status === 'open'); }

  open() {
    const c = this.chat, a = AGENTS[c.agent], no = refuses(c.agent, c.folder, this.settings().claudeOnly);
    if (no) throw new Error(no);
    const file = locate(c.agent);
    if (!file) throw new Error(`${a.name} isn't installed. In a terminal: ${a.install}`);
    const env = environment(c.agent);
    if (c.agent === 'opencode') { env.OPENCODE_CONFIG_CONTENT = openCodeRules(); env.OPENCODE_DISABLE_PROJECT_CONFIG = '1'; }
    const o = { ...program(file), env, agent: c.agent, cwd: c.folder, resume: c.session, model: c.model, auto: c.auto, instructions: instructions(this.settings()) };
    const Driver = { claude: Claude, codex: Codex }[c.agent] || Acp;
    // A late word from an agent that was already replaced is dropped.
    const sink = {}, mine = { d: null };
    for (const k of ['ready', 'text', 'textEnd', 'toolStart', 'toolEnd', 'ask', 'askGone', 'tokens', 'notice', 'done', 'closed']) {
      sink[k] = (...x) => { if (mine.d === null || mine.d === this.driver) this[`on_${k}`](...x); };
    }
    mine.d = this.driver = new Driver(o, sink);
  }

  send(text) {
    const t = text.trim();
    if (!t) return;
    if (!this.chat.items.length) this.chat.title = t.split('\n')[0].slice(0, 60);
    this.put({ id: randomUUID(), kind: 'user', text: t });
    try { if (!this.driver) this.open(); } catch (e) { this.driver = null; this.notice(e.message, true); this.setPhase('error'); return; }
    this.phase = 'working'; this.changed();
    this.driver.send(t);
  }
  stop() { this.driver?.stop(); }
  close() { const d = this.driver; this.driver = null; return d?.close(); }

  answer(id, a) {
    const i = this.byId.get(id);
    if (i?.kind !== 'ask' || i.status !== 'open' || !this.driver) return;
    i.status = a.allow ? 'allowed' : 'denied';
    if (a.answers) i.answers = a.answers;
    this.put(i);
    this.driver.answer(i.ask, a);
    if (!this.asking && this.phase === 'waiting') this.setPhase('working');
  }

  set(k, v) {
    const c = this.chat;
    if (k === 'title') c.title = v;
    if (k === 'agent' && !c.items.length) { this.close(); Object.assign(c, { agent: v, model: '', session: null }); this.models = []; }
    if (k === 'model') { c.model = v; if (v || c.agent === 'claude') this.driver?.setModel(v); else if (this.phase !== 'working' && this.phase !== 'waiting') this.close(); }
    if (k === 'auto') { c.auto = v; this.driver?.setAuto(v); }
    this.changed();
  }

  // from the agent
  on_ready({ session, model, models }) {
    this.chat.session = session || this.chat.session; this.chat.running = model || '';
    if (models?.length) this.models = models;
    this.changed();
  }
  on_text(id, delta) {
    const i = this.byId.get(id);
    if (!i) { this.goesOn(); this.put({ id, kind: 'text', text: delta }); return; }
    i.text += delta;
    this.out({ type: 'delta', chat: this.chat.id, id, text: delta });
  }
  on_textEnd(id, text) { const i = this.byId.get(id) || { id, kind: 'text' }; i.text = text; this.put(i); }
  on_toolStart(id, name, input) { this.goesOn(); this.put({ id, kind: 'tool', name, input, status: 'running', out: '' }); }
  on_toolEnd(id, bad, out) { const i = this.byId.get(id); if (i) { i.status = bad ? 'failed' : 'done'; i.out = short(out); this.put(i); } }
  on_ask({ id, tool, input, why, always }) {
    this.put({ id: `ask-${id}`, ask: id, kind: 'ask', name: tool, input, why, always, status: 'open' });
    this.setPhase('waiting');
  }
  on_askGone(id) {
    const i = this.byId.get(`ask-${id}`);
    if (i?.status === 'open') { i.status = 'gone'; this.put(i); }
    if (!this.asking && this.phase === 'waiting') this.setPhase('working');
  }
  on_tokens(n) { if (n > 0) this.chat.tokens = n; }
  on_notice(text, bad) { this.notice(text, bad); }
  on_done(ok, stopped) { this.settle(); this.setPhase(ok ? 'done' : stopped ? 'idle' : 'error'); }
  on_closed(why) {
    this.driver = null;
    const busy = this.phase === 'working' || this.phase === 'waiting';
    this.settle();
    if (busy) { this.notice(`${AGENTS[this.chat.agent].name} closed while it was working. ${why}`.trim(), true); this.setPhase('error'); }
  }
  settle() {
    for (const i of this.chat.items) {
      if (i.kind === 'ask' && i.status === 'open') { i.status = 'gone'; this.put(i); }
      if (i.kind === 'tool' && i.status === 'running') { i.status = 'stopped'; this.put(i); }
    }
  }
}

module.exports = { Session, instructions };
