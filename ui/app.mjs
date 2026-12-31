import { render } from '/markdown.mjs';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...kids); return e; };
const button = (label, fn, cls) => { const b = el('button', cls, label); b.type = 'button'; b.onclick = fn; return b; };

let S = null;            // settings, agents, platform
let room = null;
const chats = new Map(); // id: meta
let now = null;          // the open chat's id
let items = new Map(), nodes = new Map();
const drafts = new Map(), dirty = new Set();

const PHASE = { working: 'working', waiting: 'needs your answer', done: 'finished', error: 'stopped with a problem', idle: '' };

async function call(name, ...args) {
  const r = await window.app.call(name, ...args);
  if (r.error) { show({ id: `e${Date.now()}`, kind: 'notice', bad: true, text: r.error }); throw new Error(r.error); }
  return r.ok;
}

function ask(question, yes) {
  $('confirmText').textContent = question; $('confirmYes').textContent = yes;
  const d = $('confirm');
  d.returnValue = 'cancel'; d.showModal();
  return new Promise((ok) => { d.onclose = () => ok(d.returnValue === 'yes'); });
}

// ---- the list on the left

const base = (p) => p.split(/[\\/]/).filter(Boolean).pop() || p;

function drawList() {
  const all = [...chats.values()].sort((a, b) => b.updated - a.updated);
  const folders = [...new Set([...S.settings.folders, ...all.map((c) => c.folder)])];
  $('list').replaceChildren(...folders.map((f) => {
    const known = S.settings.folders.includes(f), name = el('b', '', base(f));
    name.title = f;
    const head = el('div', 'folder', name);
    if (known) {
      const add = button('+', () => newChat(f)); add.title = `New chat in ${base(f)}`; add.ariaLabel = add.title;
      const drop = button('×', async () => {
        if (await ask(`Take "${base(f)}" off the list? Its files and chats stay.`, 'Take off')) { S.settings = await call('dropFolder', f); drawList(); }
      });
      drop.title = 'Take off the list'; drop.ariaLabel = `Take ${base(f)} off the list`;
      head.append(add, drop);
    }
    return el('section', '', head, ...all.filter((c) => c.folder === f).map(row));
  }));
}

function row(c) {
  const agent = S.agents.find((a) => a.id === c.agent).name;
  const open = button(c.title, () => openChat(c.id), 'open');
  open.title = c.title;
  open.append(el('small', c.phase, PHASE[c.phase] ? `${agent}, ${PHASE[c.phase]}` : agent));
  const x = button('×', async () => {
    if (await ask(`Move the chat "${c.title}" to the trash? Project files are not touched.`, 'Move to trash')) await call('removeChat', c.id);
  }, 'x');
  x.title = 'Move this chat to the trash'; x.ariaLabel = x.title;
  const r = el('div', c.id === now ? 'chat on' : 'chat', open, x);
  return r;
}

async function newChat(folder) {
  const c = await call('newChat', folder);
  chats.set(c.id, c);
  await openChat(c.id);
  $('input').focus();
}

// ---- the open chat

async function openChat(id) {
  if (now) drafts.set(now, $('input').value);
  now = id;
  const list = id ? await call('items', id) : [];
  if (now !== id) return; // another one was opened meanwhile
  items = new Map(); nodes = new Map(); dirty.clear();
  $('log').replaceChildren();
  for (const i of list) show(i, true);
  $('input').value = drafts.get(id) || '';
  $('log').scrollTop = $('log').scrollHeight;
  drawChat(); drawList();
}

function drawChat() {
  const c = chats.get(now);
  $('composer').hidden = !c;
  $('title').textContent = c ? c.title : 'Workspace Assistant';
  $('where').textContent = c ? c.folder : '';
  if (!c) {
    $('log').replaceChildren(el('p', 'start', S.settings.folders.length ? 'Press + beside a project to start a chat.' : 'Add a project folder to begin.'));
    mood('idle');
    return;
  }
  const busy = c.phase === 'working' || c.phase === 'waiting';
  $('agent').value = c.agent; $('agent').disabled = !c.empty;
  $('agent').title = c.empty ? '' : 'Start a new chat to use another agent.';
  const known = c.models.some(([v]) => v === c.model) ? c.models : [...c.models, [c.model, c.model]];
  $('model').replaceChildren(...known.map(([v, n]) => new Option(v ? n : c.running ? `Default (${c.running})` : n, v)));
  $('model').value = c.model;
  $('auto').value = c.auto ? '1' : '';
  $('stop').hidden = !busy;
  $('tokens').textContent = c.tokens ? `${Math.round(c.tokens / 1000)}k tokens in this chat's memory` : '';
  $('input').placeholder = `Message ${S.settings.name || 'the assistant'}. Enter sends, Shift+Enter starts a new line.`;
  mood(c.phase);
}

function mood(phase) {
  const n = S.settings.name || 'The assistant';
  $('status').textContent = { idle: `${n} is free.`, working: `${n} is working.`, waiting: `${n} needs your answer.`, done: `${n} has finished.`, error: `${n} ran into a problem.` }[phase];
  room?.mood(phase);
}

/** Adds an item to the open chat, or draws it again. */
function show(i, quiet) {
  const log = $('log'), low = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
  items.set(i.id, i);
  const old = nodes.get(i.id), e = draw(i);
  if (old) {
    if (old.open && e.tagName === 'DETAILS') e.open = true;
    old.replaceWith(e);
  } else log.append(e);
  nodes.set(i.id, e);
  if (low && !quiet) log.scrollTop = log.scrollHeight;
}

function draw(i) {
  if (i.kind === 'user') return el('div', 'user', i.text);
  if (i.kind === 'text') return el('div', 'text', ...render(i.text));
  if (i.kind === 'tool') return drawTool(i);
  if (i.kind === 'ask') return i.name === 'AskUserQuestion' ? drawQuestion(i) : drawAsk(i);
  return el('div', i.bad ? 'notice bad' : 'notice', i.text);
}

const first = (s) => String(s || '').split('\n')[0];
const head = (n) => n.input.command || n.input.file_path || n.input.pattern || n.input.query || n.input.url || n.input.address || n.input.description || '';

/** Everything the tool will do, in full: nothing is left out of what the user approves. */
function detail(i) {
  const n = i.input, out = [];
  const pre = (text, cls) => { const p = el('pre', cls, String(text)); out.push(p); };
  const shown = new Set();
  const take = (k, cls) => { if (typeof n[k] === 'string') { shown.add(k); if (n[k]) pre(n[k], cls); } };
  take('command'); take('file_path'); take('old_string', 'minus'); take('new_string', 'plus'); take('content', 'plus');
  const rest = Object.fromEntries(Object.entries(n).filter(([k]) => !shown.has(k)));
  if (Object.keys(rest).length) pre(JSON.stringify(rest, null, 2));
  return out;
}

function drawTool(i) {
  const mark = { running: '…', done: '✓', failed: '✗', stopped: '–' }[i.status];
  const d = el('details', `tool ${i.status}`, el('summary', '', `${mark} ${i.name} ${first(head(i))}`), ...detail(i));
  if (i.out) d.append(el('pre', '', i.out));
  return d;
}

function drawAsk(i) {
  const e = el('div', i.status === 'open' ? 'ask' : 'ask closed', el('p', '', el('strong', '', `${S.agents.find((a) => a.id === chats.get(now).agent).name} wants to use ${i.name}`)));
  if (i.why) e.append(el('p', '', i.why));
  e.append(...detail(i));
  if (i.status !== 'open') { e.append(el('small', '', { allowed: 'Allowed', denied: 'Denied', gone: 'No longer needed' }[i.status])); return e; }
  const answer = (a) => call('answer', now, i.id, a);
  const r = el('div', 'row', button('Allow', () => answer({ allow: true }), 'main'));
  if (i.always) r.append(button("Allow and don't ask again", () => answer({ allow: true, always: true })));
  r.append(button('Deny', () => answer({ allow: false })));
  e.append(r);
  return e;
}

function drawQuestion(i) {
  const e = el('div', i.status === 'open' ? 'ask' : 'ask closed'), qs = i.input.questions || [];
  if (i.status !== 'open') {
    for (const q of qs) e.append(el('p', '', el('strong', '', q.question), ` ${i.answers?.[q.question] || 'No answer'}`));
    return e;
  }
  const fields = qs.map((q, n) => {
    const f = el('fieldset', '', el('legend', '', q.question)), kind = q.multiSelect ? 'checkbox' : 'radio';
    for (const o of q.options || []) {
      const b = el('input'); b.type = kind; b.name = `q${n}`; b.value = o.label;
      f.append(el('label', '', b, ` ${o.label}`, el('small', '', o.description ? `: ${o.description}` : '')));
    }
    const own = el('input'); own.placeholder = 'Your own answer'; own.ariaLabel = `Your own answer: ${q.question}`;
    f.append(own);
    e.append(f);
    return () => [...[...f.querySelectorAll('input:checked')].map((x) => x.value), own.value.trim()].filter(Boolean).join(', ');
  });
  const send = button('Send answer', () => {
    const answers = Object.fromEntries(qs.map((q, n) => [q.question, fields[n]()]).filter(([, v]) => v));
    if (Object.keys(answers).length === qs.length) call('answer', now, i.id, { allow: true, answers });
    else e.querySelector('small.need').hidden = false;
  }, 'main');
  const need = el('small', 'need', 'Answer every question first.'); need.hidden = true;
  e.append(el('div', 'row', send, button('Skip', () => call('answer', now, i.id, { allow: false })), need));
  return e;
}

// ---- news from the app

window.app.onEvent((e) => {
  if (!S) return;
  if (e.type === 'chat') { chats.set(e.chat.id, e.chat); drawList(); if (e.chat.id === now) drawChat(); }
  else if (e.type === 'gone') { chats.delete(e.id); drafts.delete(e.id); if (e.id === now) { now = null; openChat(null); } else drawList(); }
  else if (e.chat !== now) { /* another chat: read from the app when it is opened */ }
  else if (e.type === 'item') show(e.item);
  else if (e.type === 'delta') {
    const i = items.get(e.id);
    if (!i) return;
    i.text += e.text;
    if (!dirty.size) requestAnimationFrame(() => { for (const id of dirty) if (items.has(id)) show(items.get(id)); dirty.clear(); });
    dirty.add(e.id);
  }
});

// ---- controls

$('composer').onsubmit = (e) => {
  e.preventDefault();
  const t = $('input').value;
  if (!t.trim() || !now) return;
  $('input').value = ''; $('log').scrollTop = $('log').scrollHeight;
  call('send', now, t);
};
$('input').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('composer').requestSubmit(); } };
$('stop').onclick = () => call('stop', now);
$('agent').onchange = () => call('set', now, 'agent', $('agent').value);
$('model').onchange = () => call('set', now, 'model', $('model').value);
$('auto').onchange = () => call('set', now, 'auto', $('auto').value === '1');
$('addFolder').onclick = async () => { S.settings = await call('addFolder'); drawList(); if (!now) drawChat(); };
$('toggleRoom').onclick = async () => { apply(await call('settings', { room: !S.settings.room })); };

const form = $('settings').querySelector('form');
function modelName() { $('modelName').textContent = S.settings.modelFile ? base(S.settings.modelFile) : 'built in'; $('dropModel').hidden = !S.settings.modelFile; }
$('openSettings').onclick = () => {
  for (const k of ['theme', 'accent', 'agent', 'name', 'personality', 'claudeOnly']) form.elements[k].value = S.settings[k];
  $('accountError').textContent = ''; modelName(); $('settings').returnValue = 'cancel'; $('settings').showModal();
};
$('settings').onclose = async () => {
  if ($('settings').returnValue !== 'save') return;
  apply(await call('settings', Object.fromEntries(['theme', 'accent', 'agent', 'name', 'personality', 'claudeOnly'].map((k) => [k, form.elements[k].value]))));
};
$('pickModel').onclick = async () => { apply(await call('pickModel')); modelName(); };
$('dropModel').onclick = async () => { apply(await call('settings', { modelFile: '' })); modelName(); };

function apply(s) {
  S.settings = s;
  const root = document.documentElement.style, [r, g, b] = [1, 3, 5].map((n) => parseInt(s.accent.slice(n, n + 2), 16));
  root.colorScheme = s.theme === 'system' ? 'light dark' : s.theme;
  root.setProperty('--accent', s.accent);
  root.setProperty('--on-accent', r * 0.299 + g * 0.587 + b * 0.114 > 150 ? '#000' : '#fff');
  document.body.classList.toggle('noroom', !s.room);
  $('toggleRoom').textContent = s.room ? 'Hide room' : 'Show room';
  room?.show(s.room); room?.colour(s.accent); room?.model(s.modelFile);
  drawChat();
}

S = await call('state');
for (const c of S.chats) chats.set(c.id, c);
for (const s of [$('agent'), form.elements.agent]) s.append(...S.agents.map((a) => new Option(a.name, a.id)));
$('accounts').append(...S.agents.map((a) => button(`Sign in to ${a.name}`, async () => {
  const r = await window.app.call('signIn', a.id);
  $('accountError').textContent = r.error || '';
})));
apply(S.settings);
drawList();
const latest = [...chats.values()].sort((a, b) => b.updated - a.updated)[0];
if (latest) await openChat(latest.id);

// The chat works without the room, so a computer without 3D graphics only loses the picture.
try {
  const { Room } = await import('/room.mjs');
  room = new Room($('stage'), (why) => show({ id: `e${Date.now()}`, kind: 'notice', bad: true, text: why }));
  apply(S.settings);
} catch (e) {
  console.error('room', e);
  $('stage').hidden = true;
}
document.body.dataset.ready = room ? 'room' : 'plain';
