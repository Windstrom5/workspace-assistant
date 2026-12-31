'use strict';
// Codex: `codex app-server`.
const path = require('path');
const { Rpc, why } = require('./rpc');

/** `/bin/zsh -lc 'git status'` becomes `git status`. */
function unwrap(s) {
  const m = /^(?:\/\S*\/)?(?:zsh|bash|sh) -l?c ([\s\S]+)$/.exec(s);
  if (!m) return s;
  const b = m[1], q = b[0];
  if (b.length < 2 || (q !== "'" && q !== '"') || b[b.length - 1] !== q) return b;
  const inner = b.slice(1, -1);
  return q === "'" ? inner.replaceAll(`'\\''`, "'").replaceAll(`'"'"'`, "'") : inner.replace(/\\(["\\$`])/g, '$1');
}

/** The removed and the added side of a unified diff. */
function sides(diff) {
  const before = [], after = [];
  for (const l of String(diff).split('\n')) {
    if (/^(@@|--- |\+\+\+ |\\)/.test(l) || !l) continue;
    if (l[0] === '-') before.push(l.slice(1));
    else if (l[0] === '+') after.push(l.slice(1));
    else { before.push(l.slice(1)); after.push(l.slice(1)); }
  }
  return { before: before.join('\n'), after: after.join('\n') };
}

const SIGN_IN = 'Codex isn\'t signed in. Open Settings, press "Sign in" beside Codex, then send your message again.';

class Codex extends Rpc {
  constructor(o, sink) {
    super({ ...o, args: [...o.args, 'app-server'] }, sink, null);
    this.turnID = ''; this.failure = '';
    this.start().catch((e) => this.broken(`Codex could not start: ${e.message}`));
  }

  async start() {
    await this.call('initialize', { clientInfo: { name: 'workspace_assistant', title: 'Workspace Assistant', version: '1' }, capabilities: null });
    this.note('initialized');
    const a = await this.call('account/read', {}).catch(() => ({}));
    this.signedOut = !a.account && a.requiresOpenaiAuth === true;
    const l = await this.call('model/list', {}).catch(() => ({}));
    this.models = (l.data || []).filter((m) => !m.hidden && m.model).map((m) => [m.model, m.displayName || m.model]);
    await this.thread(this.o.resume);
  }

  async thread(old) {
    const p = {
      cwd: this.o.cwd, approvalPolicy: this.auto ? 'on-request' : 'untrusted', approvalsReviewer: 'user',
      sandbox: this.auto ? 'workspace-write' : 'read-only', config: { 'sandbox_workspace_write.network_access': false },
      developerInstructions: this.o.instructions,
    };
    if (this.model) p.model = this.model;
    if (old) { p.threadId = old; p.excludeTurns = true; }
    let r;
    try { r = await this.call(old ? 'thread/resume' : 'thread/start', p); } catch (e) {
      if (!old) throw e;
      this.sink.notice(`The earlier Codex session could not be opened (${e.message}). This goes on in a new one, without its memory.`, true);
      return this.thread(null);
    }
    if (!r.thread?.id) throw new Error('no session was opened');
    this.session = r.thread.id;
    this.model = this.model || r.model || '';
    return this.ready();
  }

  turn(text) {
    if (this.signedOut) { this.finish(false, SIGN_IN); this.close(); return; } // the next message starts it fresh and looks again
    this.turnID = ''; this.failure = '';
    // Edits stay in the project folder and commands have no network. Everything beyond that asks.
    const sandboxPolicy = this.auto
      ? { type: 'workspaceWrite', writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false }
      : { type: 'readOnly', networkAccess: false };
    const p = {
      threadId: this.session, input: [{ type: 'text', text, text_elements: [] }],
      approvalPolicy: this.auto ? 'on-request' : 'untrusted', approvalsReviewer: 'user', sandboxPolicy,
    };
    if (this.model) p.model = this.model;
    const n = this.turnNo;
    this.call('turn/start', p).then((r) => {
      if (n === this.turnNo && this.busy) this.began(r.turn?.id);
    }, (e) => { if (n === this.turnNo) this.finish(false, `Codex could not start: ${e.message}`); });
  }
  began(id) { if (!this.turnID && id) { this.turnID = id; if (this.stopping) this.cancel(); } }
  cancel() { if (this.turnID) this.call('turn/interrupt', { threadId: this.session, turnId: this.turnID }).catch(() => {}); }

  noted(m, p) {
    if (p.threadId && p.threadId !== this.session) return; // a helper's own thread
    const item = p.item || {}, id = item.id || p.itemId || '';
    switch (m) {
      case 'turn/started': this.began(p.turn?.id); break;
      case 'item/agentMessage/delta': this.say(id, p.delta); break;
      case 'item/started': this.item(id, item, false); break;
      case 'item/completed': this.item(id, item, true); break;
      case 'thread/tokenUsage/updated': this.sink.tokens(p.tokenUsage?.last?.inputTokens || 0); break;
      case 'error': if (!p.willRetry) this.failure = why(p.error); break;
      case 'turn/completed': {
        const t = p.turn || {};
        if (this.turnID && t.id !== this.turnID) return;
        if (t.status === 'completed') this.finish(true);
        else if (t.status === 'failed') this.finish(false, t.error ? why(t.error) : this.failure || 'Codex stopped with an error.');
        else this.finish(false);
        break;
      }
      default: break;
    }
  }

  full(p) { return !p || path.isAbsolute(p) ? p || '' : path.join(this.o.cwd, p); }

  item(id, i, done) {
    const bad = i.status === 'failed' || i.status === 'declined';
    switch (i.type) {
      case 'agentMessage':
        if (!done || !i.text) return;
        if (this.textID !== id) { this.closeText(); this.textID = id; }
        this.closeText(i.text);
        break;
      case 'commandExecution':
        this.toolStart(id, 'Bash', { command: unwrap(i.command || '') });
        if (done) {
          const code = i.exitCode || 0, out = i.aggregatedOutput || '';
          this.toolEnd(id, bad || code !== 0, code ? `Exit code ${code}\n${out}` : bad ? `Not run. ${out}` : out);
        }
        break;
      case 'fileChange':
        (i.changes || []).forEach((c, n) => {
          const file_path = this.full(c.path), kind = c.kind?.type, k = `${id}-${n}`;
          if (kind === 'add') this.toolStart(k, 'Write', { file_path, content: c.diff || '' });
          else { const d = sides(c.diff || ''); this.toolStart(k, 'Edit', { file_path, old_string: d.before, new_string: kind === 'delete' ? '' : d.after }); }
          if (done) this.toolEnd(k, bad, bad ? 'Not changed' : kind === 'delete' ? 'Deleted' : 'Changed');
        });
        break;
      case 'mcpToolCall':
        this.toolStart(id, `${i.server || ''}: ${i.tool || ''}`, i.arguments || {});
        if (done) this.toolEnd(id, bad, (i.result?.content || []).map((c) => c.text || '').join('\n') + (i.error?.message || ''));
        break;
      case 'webSearch': if (done) { this.toolStart(id, 'WebSearch', { query: i.query || '' }); this.toolEnd(id, false, ''); } break;
      default: break;
    }
  }

  asked(id, m, p) {
    const reason = p.reason || '';
    const decide = (a) => this.reply(id, { decision: a.allow ? (a.always ? 'acceptForSession' : 'accept') : this.stopping ? 'cancel' : 'decline' });
    switch (m) {
      case 'item/commandExecution/requestApproval': {
        const host = p.networkApprovalContext?.host, cmd = unwrap(p.command || '');
        this.ask('Bash', { command: cmd || `Reach ${host || 'the network'}` }, [reason, host && `Wants to reach ${host}.`].filter(Boolean).join(' '), true, decide);
        break;
      }
      case 'item/fileChange/requestApproval': {
        const parts = [...this.tools].filter(([k]) => k.startsWith(`${p.itemId}-`)).map(([, t]) => t.input);
        const input = parts.length === 1 ? parts[0] : { file_path: parts.map((x) => x.file_path).sort().join('\n') || p.grantRoot || this.o.cwd };
        this.ask('Edit', input, reason, true, decide);
        break;
      }
      case 'item/permissions/requestApproval':
        this.ask('More access', { wants: JSON.stringify(p.permissions || {}, null, 2) }, reason, false,
          (a) => this.reply(id, { permissions: a.allow ? p.permissions || {} : {}, scope: 'turn' }));
        break;
      case 'item/tool/requestUserInput': {
        const qs = p.questions || [];
        if (qs.some((q) => q.isSecret)) { this.sink.notice('Codex asked for a secret. This app never sends one; nothing was sent.', true); this.reply(id, { answers: {} }); return; }
        const questions = qs.map((q) => ({ question: q.question || '', header: q.header || '', multiSelect: false, options: q.options || [] }));
        this.ask('AskUserQuestion', { questions }, '', false, (a) => {
          const answers = {};
          for (const q of qs) if (a.answers?.[q.question]) answers[q.id] = { answers: [a.answers[q.question]] };
          this.reply(id, { answers });
        });
        break;
      }
      case 'mcpServer/elicitation/request': this.reply(id, { action: 'decline', content: null, _meta: null }); break;
      default: this.unsupported(id);
    }
  }
}

module.exports = { Codex, unwrap, sides };
