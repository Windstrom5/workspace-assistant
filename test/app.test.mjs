import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { blocks, spans } from '../ui/markdown.mjs';

const require = createRequire(import.meta.url);
const { shimTarget, refuses, environment, setAccounts } = require('../src/agents.js');
const { inside } = require('../src/acp.js');
const { unwrap, sides } = require('../src/codex.js');
const { Session } = require('../src/session.js');
const { Store } = require('../src/store.js');
const here = path.dirname(fileURLToPath(import.meta.url));
const temp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-')); t.after(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })); return d; };

/** Runs one message through a stand-in agent and answers its question. */
async function run(t, agent, allow) {
  const folder = temp(t);
  process.env[`WA_${agent.toUpperCase()}`] = path.join(here, `fake-${agent === 'opencode' ? 'acp' : agent}.mjs`);
  const chat = { id: 'c', title: 'New chat', folder, agent, model: '', auto: false, session: null, items: [] };
  let finish;
  const end = new Promise((ok) => { finish = ok; });
  const seen = [];
  const s = new Session(chat, () => ({ name: 'Test', personality: '', claudeOnly: '' }), (e) => {
    if (e.type === 'item' && e.item.kind === 'ask' && e.item.status === 'open') setImmediate(() => s.answer(e.item.id, { allow }));
    if (e.type === 'chat') { seen.push(e.chat.phase); if (['done', 'error'].includes(e.chat.phase)) finish(); }
  }, () => {});
  const timer = setTimeout(finish, 15000);
  s.send('hello');
  await end;
  clearTimeout(timer);
  await s.close(); // Windows does not delete a folder that a running program uses
  return { chat, seen, s };
}

for (const agent of ['claude', 'codex', 'opencode']) {
  test(`${agent}: a turn with a permission that is allowed`, async (t) => {
    const { chat, seen, s } = await run(t, agent, true);
    assert.equal(s.phase, 'done', JSON.stringify(chat.items));
    assert.ok(seen.includes('waiting'));
    assert.equal(chat.items.find((i) => i.kind === 'ask').status, 'allowed');
    assert.equal(chat.items.find((i) => i.kind === 'tool').status, 'done');
    assert.ok(chat.session);
  });
  test(`${agent}: a denied permission does not run`, async (t) => {
    const { chat } = await run(t, agent, false);
    assert.equal(chat.items.find((i) => i.kind === 'ask').status, 'denied');
    assert.equal(chat.items.find((i) => i.kind === 'tool').status, 'failed');
  });
}

test('a streamed text is kept once', async (t) => {
  const { chat } = await run(t, 'claude', true);
  assert.deepEqual(chat.items.filter((i) => i.kind === 'text').map((i) => i.text), ['I will **check** the folder first.', 'Everything is clean.']);
});

test('npm .cmd files: the script behind them', () => {
  assert.equal(shimTarget('IF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n)\r\n"%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*'), 'node_modules\\@openai\\codex\\bin\\codex.js');
  assert.equal(shimTarget('@"%~dp0\\node_modules\\x\\x.exe" %*'), 'node_modules\\x\\x.exe');
  assert.equal(shimTarget('echo hi'), null);
});

test('edits without asking stay inside the project', (t) => {
  const d = temp(t);
  fs.mkdirSync(path.join(d, 'src'));
  const ok = (...p) => inside([path.join(d, ...p)], d);
  assert.ok(ok('src', 'new', 'a.js'));
  for (const p of [['..', 'other.js'], ['.git', 'config'], ['.GIT', 'config'], ['.env.local'], ['.claude', 'settings.json'], ['src', '.git.', 'x']]) assert.equal(ok(...p), false, p.join('/'));
  assert.equal(inside([], d), false);
});

test('sign-ins and keys from outside the app are not used', (t) => {
  const d = temp(t);
  t.after(() => { setAccounts(null); delete process.env.OPENAI_API_KEY; delete process.env.ANTHROPIC_API_KEY; delete process.env.CLAUDE_CONFIG_DIR; });
  Object.assign(process.env, { OPENAI_API_KEY: 'x', ANTHROPIC_API_KEY: 'x', CLAUDE_CONFIG_DIR: '/elsewhere' });
  setAccounts(d);
  const claude = environment('claude'), codex = environment('codex');
  assert.equal(claude.CLAUDE_CONFIG_DIR, path.join(d, 'claude'));
  assert.equal(codex.CODEX_HOME, path.join(d, 'codex'));
  for (const e of [claude, codex]) assert.ok(!e.OPENAI_API_KEY && !e.ANTHROPIC_API_KEY);
});

test('folders kept for Claude Code, by path or git address', (t) => {
  const d = temp(t);
  fs.mkdirSync(path.join(d, '.git')); fs.mkdirSync(path.join(d, 'sub'));
  fs.writeFileSync(path.join(d, '.git', 'config'), 'url = git@example.com:Acme/site.git');
  assert.match(refuses('codex', path.join(d, 'sub'), 'acme'), /kept for Claude Code/);
  assert.equal(refuses('claude', d, 'acme'), null);
  assert.equal(refuses('codex', d, 'other-client'), null);
});

test('Codex texts', () => {
  assert.equal(unwrap("/bin/zsh -lc 'git status'"), 'git status');
  assert.deepEqual(sides('@@ -1 +1 @@\n-a\n+b\n c'), { before: 'a\nc', after: 'b\nc' });
});

test('Markdown never makes a link out of anything but a web address', () => {
  assert.deepEqual(blocks('# T\n\n- a\n- b\n\n```js\nx\n```\nend').map((b) => b.type), ['head', 'list', 'code', 'para']);
  assert.ok(spans('[x](javascript:alert(1))').every((s) => s.type === 'text'));
  assert.equal(spans('see https://example.com/a.').find((s) => s.type === 'link').href, 'https://example.com/a');
});

test('settings survive a restart, a broken file starts clean', (t) => {
  const d = temp(t);
  const a = new Store(d); a.saveSettings({ ...a.settings, name: 'Zed' });
  assert.equal(new Store(d).settings.name, 'Zed');
  fs.writeFileSync(path.join(d, 'settings.json'), '{');
  assert.equal(new Store(d).settings.name, 'Pico');
});
