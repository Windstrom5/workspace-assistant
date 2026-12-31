'use strict';
// Starts the real app with a stand-in agent, sends a message, allows the command and takes pictures: `npm run smoke`.
const { app } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-smoke-')), project = path.join(data, 'sample-project'), shots = path.join(__dirname, '..', 'smoke');
fs.mkdirSync(project); fs.mkdirSync(shots, { recursive: true });
fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ folders: [project] }));
process.env.WA_CLAUDE = path.join(__dirname, 'fake-claude.mjs');
app.setPath('userData', data);
app.commandLine.appendSwitch('enable-unsafe-swiftshader'); // build machines have no graphics card

const wait = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
const fail = (why) => { console.error('SMOKE FAILED:', why); app.exit(1); };
setTimeout(() => fail('it took longer than 90 seconds'), 90000);

app.on('browser-window-created', (_e, win) => {
  win.webContents.on('console-message', (e) => console.log('page:', e.message));
  win.webContents.on('preload-error', (_x, _p, e) => fail(e.message));
  win.webContents.once('did-finish-load', async () => {
    const js = (code) => win.webContents.executeJavaScript(code);
    const until = async (what, code) => { for (let n = 0; n < 150; n++) { if (await js(`!!(${code})`)) return; await wait(200); } throw new Error(`${what} did not happen`); };
    const shot = async (name) => fs.writeFileSync(path.join(shots, `${name}.png`), (await win.webContents.capturePage()).toPNG());
    try {
      await until('start', 'document.body.dataset.ready');
      console.log('room:', await js('document.body.dataset.ready'));
      await js(`document.querySelector('.folder button').click()`);
      await until('new chat', `!document.getElementById('composer').hidden`);
      await js(`document.getElementById('input').value = 'Is my project clean?'; document.getElementById('composer').requestSubmit()`);
      await until('permission card', `document.querySelector('.ask .main')`);
      await wait(4000); await shot('1-permission');
      await js(`document.querySelector('.ask .main').click()`);
      await until('answer', `document.getElementById('log').textContent.includes('Everything is clean.')`);
      await wait(1500); await shot('2-finished');
      await js(`document.getElementById('openSettings').click()`);
      await wait(500); await shot('3-settings');
      if (await js('document.body.dataset.ready') !== 'room') throw new Error('the 3D room did not start');
      console.log('SMOKE OK'); app.exit(0);
    } catch (e) { await shot('failed').catch(() => {}); fail(e.message); }
  });
});

require('../src/main.js');
