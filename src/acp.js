'use strict';
// OpenCode and Gemini CLI: the Agent Client Protocol.
const fs = require('fs');
const path = require('path');
const { Rpc } = require('./rpc');
const { AGENTS } = require('./agents');

/** OpenCode allows everything by default. These rules ask first, and a project's own file can't undo them. */
function openCodeRules() {
  const r = (action, effect, resource = '*') => ({ action, resource, effect });
  const rules = [r('*', 'ask'), ...['read', 'glob', 'grep', 'question', 'skill'].map((a) => r(a, 'allow')),
    r('read', 'ask', '*.env'), r('read', 'ask', '*.env.*'), r('external_directory', 'ask')];
  const explore = ['shell', 'webfetch', 'websearch', 'external_directory'].map((a) => r(a, 'ask'));
  return JSON.stringify({ share: 'disabled', permissions: rules, agents: { build: { permissions: rules }, general: { permissions: rules }, explore: { permissions: explore } } });
}

/** The real path of a file that may not exist yet. */
function real(p) {
  const tail = [];
  for (let d = path.resolve(p); ; d = path.dirname(d)) {
    try { return path.join(fs.realpathSync.native(d), ...tail); } catch { tail.unshift(path.basename(d)); }
    if (path.dirname(d) === d) return path.resolve(p);
  }
}

const KEEP_OUT = new Set(['.git', '.opencode', '.gemini', '.codex', '.claude', '.vscode', '.husky', 'opencode.json', 'opencode.jsonc']);

/** Plain project files only: not git's own, not an agent's settings, not keys. */
function inside(files, cwd) {
  const root = real(cwd);
  return files.length > 0 && files.every((f) => {
    const rel = path.relative(root, real(f));
    if (!rel || path.isAbsolute(rel)) return false;
    return rel.split(/[\\/]/).every((part) => {
      const n = part.toLowerCase().replace(/[. ]+$/, ''); // Windows ignores dots and spaces at the end
      return n !== '' && !KEEP_OUT.has(n) && !n.startsWith('.env') && !/:|~\d/.test(n);
    });
  });
}

function filesOf(t, cwd) {
  const raw = t.rawInput || {};
  const all = [raw.path, raw.filePath, raw.file_path, ...(t.locations || []).map((l) => l.path),
    ...(t.content || []).filter((c) => c.type === 'diff').map((c) => c.path)];
  return [...new Set(all.filter((x) => typeof x === 'string' && x).map((x) => path.resolve(cwd, x)))].sort();
}

/** An ACP tool call in the names this app shows. `whole`: its arguments have arrived. */
function toolOf(t, cwd) {
  const raw = t.rawInput || {}, title = t.title || '', files = filesOf(t, cwd);
  const has = (...k) => k.map((x) => raw[x]).find((v) => typeof v === 'string' && v);
  const file_path = files.join('\n') || title;
  switch (t.kind) {
    case 'execute': { const c = has('command', 'cmd'); return { name: 'Bash', input: { command: c || title }, whole: !!c }; }
    case 'delete': return { name: 'Delete', input: { file_path }, whole: files.length > 0 };
    case 'move': return { name: 'Move', input: { file_path, description: title }, whole: files.length > 0 };
    case 'edit': {
      const d = (t.content || []).find((c) => c.type === 'diff');
      const before = d?.oldText ?? has('oldString', 'old_string'), after = d?.newText ?? has('newString', 'new_string', 'content');
      if (!before) return { name: 'Write', input: { file_path, content: after || '' }, whole: files.length > 0 && after !== undefined };
      return { name: 'Edit', input: { file_path, old_string: before, new_string: after || '' }, whole: files.length > 0 };
    }
    case 'read': return { name: 'Read', input: { file_path }, whole: files.length > 0 };
    case 'search': { const q = has('pattern', 'query'); return { name: 'Search', input: { pattern: q || title }, whole: !!q }; }
    case 'fetch': { const u = has('url', 'query'); return { name: 'Web', input: { address: u || title }, whole: !!u }; }
    default: return { name: t.name || 'Tool', input: { description: title, ...raw }, whole: Object.keys(raw).length > 0 };
  }
}

class Acp extends Rpc {
  constructor(o, sink) {
    super({ ...o, args: [...o.args, o.agent === 'gemini' ? '--acp' : 'acp'] }, sink, '2.0');
    this.name = AGENTS[o.agent].name; this.first = true; this.replaying = false; this.option = '';
    this.seen = new Map(); this.ended = new Set();
    this.signIn = `${this.name} isn't signed in. Open Settings, press "Sign in" beside ${this.name}, then send your message again.`;
    this.start().catch((e) => this.broken(`${this.name} could not start: ${e.message}`));
  }

  async start() {
    const r = await this.call('initialize', {
      protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: 'workspace-assistant', title: 'Workspace Assistant', version: '1' },
    });
    const can = r.agentCapabilities || {}, old = this.o.resume;
    if (old && can.sessionCapabilities?.resume) return this.open('session/resume', old);
    if (old && can.loadSession) return this.open('session/load', old);
    if (old) this.sink.notice(`${this.name} can't reopen the earlier session. This goes on in a new one, without its memory.`, true);
    return this.open('session/new', null);
  }

  async open(method, old) {
    const p = { cwd: this.o.cwd, mcpServers: [] };
    if (old) { p.sessionId = old; this.replaying = true; }
    let r;
    try { r = await this.call(method, p); } catch (e) {
      this.replaying = false;
      if (e.code === -32000) { this.signedOut = true; this.isReady = true; this.next(); return undefined; }
      if (!old) throw e;
      this.sink.notice(`The earlier ${this.name} session could not be opened (${e.message}). This goes on in a new one, without its memory.`, true);
      return this.open('session/new', null);
    }
    this.replaying = false;
    this.session = old || r.sessionId;
    if (!this.session) throw new Error('no session was opened');
    const now = this.options(r.configOptions);
    if (!this.model) this.model = now;
    else if (this.option && this.model !== now) {
      await this.call('session/set_config_option', { sessionId: this.session, configId: this.option, value: this.model }).catch((e) => {
        this.sink.notice(`The model ${this.model} is not available: ${e.message}`, true); this.model = now;
      });
    }
    return this.ready();
  }
  options(list) {
    const o = (list || []).find((x) => x.category === 'model');
    if (!o) return '';
    this.option = o.id || '';
    this.models = (o.options || []).flatMap((x) => x.options || [x]).filter((x) => x.value).map((x) => [x.value, x.name || x.value]);
    return o.currentValue || '';
  }
  setModel(m) {
    this.model = m;
    if (!this.isReady || !m || !this.option) return;
    this.call('session/set_config_option', { sessionId: this.session, configId: this.option, value: m })
      .catch((e) => this.sink.notice(`The model could not be changed: ${e.message}`, true));
  }

  turn(text) {
    if (this.signedOut) { this.finish(false, this.signIn); this.close(); return; }
    const prompt = [{ type: 'text', text }];
    if (this.first) { this.first = false; prompt.unshift({ type: 'text', text: `Instructions from the app this chat runs in. Follow them, don't answer them:\n\n${this.o.instructions}\n\nThe user's message:` }); }
    this.call('session/prompt', { sessionId: this.session, prompt }).then((r) => {
      if (r.stopReason === 'end_turn') this.finish(true);
      else if (r.stopReason === 'cancelled') this.finish(false);
      else if (r.stopReason === 'refusal') this.finish(false, `${this.name} refused this request.`);
      else this.finish(false, `${this.name} stopped early: it reached its limit for one task.`);
    }, (e) => {
      if (e.code === -32000) { this.finish(false, this.signIn); this.close(); } else this.finish(false, `${this.name} stopped: ${e.message}`);
    });
  }
  cancel() { this.note('session/cancel', { sessionId: this.session }); }

  /** What is known about a tool call so far, with the new parts added. */
  merge(id, u) {
    const all = { ...(this.seen.get(id) || {}) };
    for (const [k, v] of Object.entries(u)) if (v !== null && v !== undefined) all[k] = v;
    this.seen.set(id, all);
    return all;
  }

  noted(m, p) {
    if (m !== 'session/update' || this.replaying) return;
    const u = p.update || {};
    switch (u.sessionUpdate) {
      case 'agent_message_chunk': this.say(u.messageId || this.textID || `t${this.turnNo}-${++this.id}`, u.content?.text); break;
      case 'tool_call': case 'tool_call_update': {
        const id = u.toolCallId;
        if (!id || this.ended.has(id)) return;
        const all = this.merge(id, u), done = all.status === 'completed' || all.status === 'failed', t = toolOf(all, this.o.cwd);
        if (done || t.whole) this.toolStart(id, t.name, t.input); // the first note often has no arguments yet
        if (!done) return;
        this.ended.add(id); this.seen.delete(id);
        const out = (all.content || []).map((c) => c.text || c.content?.text || '').filter(Boolean).join('\n');
        this.toolEnd(id, all.status === 'failed' || !!all.rawOutput?.metadata?.exit, out);
        break;
      }
      case 'usage_update': this.sink.tokens(u.used || 0); break;
      case 'config_option_update': { const now = this.options(u.configOptions); if (now && now !== this.model) { this.model = now; this.announce(); } break; }
      default: break;
    }
  }

  asked(id, m, p) {
    if (m !== 'session/request_permission') { this.unsupported(id); return; }
    const call = p.toolCall || {}, tid = call.toolCallId || `call-${++this.id}`, all = this.merge(tid, call), t = toolOf(all, this.o.cwd);
    const pick = (...kinds) => kinds.map((k) => (p.options || []).find((o) => o.kind === k)).find(Boolean)?.optionId;
    const decide = ({ allow, always }) => {
      const optionId = allow ? pick(...(always ? ['allow_always', 'allow_once'] : ['allow_once'])) : pick('reject_once', 'reject_always');
      const cancelled = !optionId || (this.stopping && !allow);
      this.reply(id, { outcome: cancelled ? { outcome: 'cancelled' } : { outcome: 'selected', optionId } });
    };
    if (this.stopping) { decide({ allow: false }); return; }
    this.toolStart(tid, t.name, t.input);
    if (this.auto && all.kind === 'edit' && inside(filesOf(all, this.o.cwd), this.o.cwd)) { decide({ allow: true }); return; }
    this.ask(t.name, t.input, '', !!pick('allow_always'), decide);
  }
}

module.exports = { Acp, openCodeRules, inside, toolOf };
