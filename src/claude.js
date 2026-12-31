'use strict';
// Claude Code: stream-json on stdin and stdout.
const { randomUUID } = require('crypto');
const { jsonProcess } = require('./lines');

function words(c) {
  if (typeof c === 'string') return c;
  return Array.isArray(c) ? c.map((b) => b?.text || (b?.type === 'image' ? '[image]' : '')).filter(Boolean).join('\n') : '';
}

/** `o`: { cmd, args, cwd, env, resume, model, auto, instructions }. `sink`: see Session. */
class Claude {
  constructor(o, sink) {
    this.sink = sink; this.asks = new Map(); this.stopping = false; this.stream = null; this.msg = ''; this.n = 0;
    const args = [...o.args, '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
      '--include-partial-messages', '--permission-prompt-tool', 'stdio', '--permission-mode', o.auto ? 'acceptEdits' : 'default',
      '--append-system-prompt', o.instructions];
    if (o.model) args.push('--model', o.model);
    if (o.resume) args.push('--resume', o.resume);
    this.p = jsonProcess({ ...o, args }, (x) => this.read(x), (why) => sink.closed(why));
  }

  send(text) { this.stopping = false; this.p.write({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } }); }
  control(request) { this.p.write({ type: 'control_request', request_id: randomUUID(), request }); }
  stop() { this.stopping = true; this.control({ subtype: 'interrupt' }); }
  setAuto(on) { this.control({ subtype: 'set_permission_mode', mode: on ? 'acceptEdits' : 'default' }); }
  setModel(m) { this.control({ subtype: 'set_model', model: m || 'default' }); }
  close() { return this.p.kill(); }

  answer(id, { allow, always, answers }) {
    const a = this.asks.get(id);
    if (!a) return;
    this.asks.delete(id);
    const response = allow
      ? { behavior: 'allow', updatedInput: answers ? { ...a.input, answers } : a.input }
      : { behavior: 'deny', message: 'The user denied this.' };
    if (allow && always && a.suggestions) response.updatedPermissions = a.suggestions;
    this.p.write({ type: 'control_response', response: { subtype: 'success', request_id: id, response } });
  }

  read(o) {
    const s = this.sink;
    switch (o.type) {
      case 'system':
        if (o.subtype === 'init') s.ready({ session: o.session_id, model: o.model });
        else if (o.subtype === 'compact_boundary') s.notice('The earlier part of this chat was summarised to save room.', false);
        break;
      case 'stream_event': if (!o.parent_tool_use_id) this.event(o.event || {}); break;
      case 'assistant': if (!o.parent_tool_use_id) this.assistant(o.message || {}); break;
      case 'user':
        if (o.parent_tool_use_id || !Array.isArray(o.message?.content)) break;
        for (const b of o.message.content) if (b.type === 'tool_result') s.toolEnd(b.tool_use_id, !!b.is_error, words(b.content));
        break;
      case 'control_request': this.request(o.request_id, o.request || {}); break;
      case 'control_cancel_request': this.asks.delete(o.request_id); s.askGone(o.request_id); break;
      case 'result': {
        const ok = !o.is_error && o.subtype === 'success';
        const why = o.result || (o.errors || []).join('\n') || 'Claude Code stopped with an error.';
        const login = !ok && /\/login|not logged in|authentication/i.test(why);
        if (!ok && !this.stopping) s.notice(login ? `Claude Code isn't signed in. Open Settings, press "Sign in" beside Claude Code, then send your message again. (${why})` : why, true);
        this.stream = null; this.asks.clear();
        s.done(ok, this.stopping); this.stopping = false;
        if (login) this.close(); // the next message starts it fresh and looks again
        break;
      }
      default: break;
    }
  }

  event(e) {
    if (e.type === 'message_start') this.msg = e.message?.id || randomUUID();
    else if (e.type === 'content_block_start') this.stream = e.content_block?.type === 'text' ? `${this.msg}-${e.index}` : null;
    else if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta' && this.stream) this.sink.text(this.stream, e.delta.text);
  }

  assistant(m) {
    for (const b of m.content || []) {
      if (b.type === 'text' && b.text) { this.sink.textEnd(this.stream || `${m.id}-t${this.n++}`, b.text); this.stream = null; }
      else if (b.type === 'tool_use') this.sink.toolStart(b.id, b.name, b.input || {});
    }
    const u = m.usage;
    if (u) this.sink.tokens((u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0));
  }

  request(id, r) {
    if (r.subtype !== 'can_use_tool') {
      this.p.write({ type: 'control_response', response: { subtype: 'error', request_id: id, error: 'Not supported by this app' } });
      return;
    }
    const input = r.input || {}, suggestions = r.permission_suggestions?.length ? r.permission_suggestions : null;
    this.asks.set(id, { input, suggestions });
    this.sink.ask({ id, tool: r.tool_name, input, why: r.description || r.decision_reason || '', always: !!suggestions });
  }
}

module.exports = { Claude };
