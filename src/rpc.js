'use strict';
const { jsonProcess } = require('./lines');

/** Requests, answers and notes over JSON lines: the base for Codex and the Agent Client Protocol. */
class Rpc {
  constructor(o, sink, version) {
    this.o = o; this.sink = sink; this.version = version; this.id = 0; this.calls = new Map(); this.asks = new Map();
    this.session = ''; this.model = o.model || ''; this.auto = o.auto; this.models = [];
    this.isReady = false; this.busy = false; this.stopping = false; this.signedOut = false; this.queue = [];
    this.tools = new Map(); this.running = new Set(); this.textID = ''; this.textBuf = ''; this.turnNo = 0;
    this.p = jsonProcess(o, (x) => this.read(x), (why) => sink.closed(why));
  }

  // to the agent
  put(o) { this.p.write(this.version ? { jsonrpc: this.version, ...o } : o); }
  call(method, params) {
    return new Promise((ok, no) => {
      const id = ++this.id;
      this.calls.set(id, (r, e) => (e ? no(Object.assign(new Error(why(e)), { code: e.code })) : ok(r || {})));
      this.put({ id, method, params });
    });
  }
  note(method, params) { this.put(params ? { method, params } : { method }); }
  reply(id, result) { this.put({ id, result }); }
  unsupported(id) { this.put({ id, error: { code: -32601, message: 'Not supported by this app' } }); }

  read(o) {
    if (!o.method) {
      const then = this.calls.get(o.id);
      if (then) { this.calls.delete(o.id); then(o.result, o.error); }
      return;
    }
    if (o.id !== undefined) this.asked(o.id, o.method, o.params || {});
    else this.noted(o.method, o.params || {});
  }

  // from the app
  send(text) { this.queue.push(text); this.next(); }
  next() {
    if (!this.isReady || this.busy || !this.queue.length) return;
    this.busy = true; this.turnNo += 1;
    this.turn(this.queue.shift());
  }
  setAuto(on) { this.auto = on; }
  setModel(m) { this.model = m; }
  close() { return this.p.kill(); }
  answer(id, a) { const then = this.asks.get(id); if (then) { this.asks.delete(id); then(a); } }
  stop() {
    if (!this.busy) return;
    this.stopping = true;
    for (const id of [...this.asks.keys()]) { this.sink.askGone(id); this.answer(id, { allow: false }); }
    this.cancel();
  }

  // to the app
  ask(tool, input, whyText, always, then) {
    const id = `ask-${++this.id}`;
    this.asks.set(id, then);
    this.sink.ask({ id, tool, input, why: whyText, always });
  }
  say(id, delta) {
    if (!delta) return;
    if (this.textID !== id) { this.closeText(); this.textID = id; }
    this.textBuf += delta;
    this.sink.text(id, delta);
  }
  closeText(full) {
    const t = full ?? this.textBuf;
    if (this.textID && t) this.sink.textEnd(this.textID, t);
    this.textID = ''; this.textBuf = '';
  }
  toolStart(id, name, input) {
    if (this.tools.has(id)) return;
    this.closeText(); this.tools.set(id, { name, input }); this.running.add(id);
    this.sink.toolStart(id, name, input);
  }
  toolEnd(id, bad, out) { if (this.running.delete(id)) this.sink.toolEnd(id, bad, out || ''); }
  ready() { this.isReady = true; this.announce(); this.next(); }
  announce() { this.sink.ready({ session: this.session, model: this.model, models: this.models }); }
  finish(ok, whyText) {
    if (!this.busy) return;
    this.closeText();
    for (const id of [...this.running]) this.toolEnd(id, !ok, ok ? '' : 'Stopped');
    for (const id of this.asks.keys()) this.sink.askGone(id);
    this.asks.clear(); this.tools.clear();
    const stopped = this.stopping;
    this.busy = false; this.stopping = false;
    if (whyText && !stopped) this.sink.notice(whyText, true);
    this.sink.done(ok, stopped);
    this.next();
  }
  broken(whyText) { this.sink.notice(whyText, true); this.close(); }
}

function why(e) {
  const more = e?.data?.message || e?.data?.details;
  return [e?.message, more].filter((x) => typeof x === 'string' && x).join(': ') || 'unknown error';
}

module.exports = { Rpc, why };
