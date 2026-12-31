'use strict';
const { spawn } = require('child_process');
const { StringDecoder } = require('string_decoder');
const { win } = require('./agents');

/** Splits a stream into lines at "\n" only (JSON may hold other line separators as they are). */
function eachLine(stream, fn) {
  const dec = new StringDecoder('utf8');
  let buf = '';
  stream.on('data', (d) => {
    buf += dec.write(d);
    let i;
    while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (l) fn(l); }
  });
  stream.on('end', () => { const l = (buf + dec.end()).trim(); buf = ''; if (l) fn(l); });
}

/** Starts a program that speaks one JSON object per line. `closed(reason)` is called once. */
function jsonProcess({ cmd, args, cwd, env }, onObject, closed) {
  const p = spawn(cmd, args, { cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  let last = '', over = false;
  const end = (why) => { if (!over) { over = true; closed(why); } };
  eachLine(p.stdout, (l) => { let o; try { o = JSON.parse(l); } catch { return; } if (o && typeof o === 'object') onObject(o); });
  eachLine(p.stderr, (l) => { last = l.slice(0, 300); });
  p.stdin.on('error', () => {});
  p.on('error', (e) => end(e.message));
  const ended = new Promise((ok) => { p.on('close', ok); p.on('error', ok); });
  p.on('close', (code) => end(last || (code ? `It ended with code ${code}.` : '')));
  return {
    write(o) { if (!over && p.stdin.writable) p.stdin.write(JSON.stringify(o) + '\n'); },
    /** Resolves when the program has ended. */
    kill() {
      if (over || !p.pid) return ended;
      // On Windows, ending a process leaves its children running.
      if (win) spawn('taskkill', ['/pid', String(p.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => p.kill());
      else p.kill();
      return ended;
    },
  };
}

module.exports = { eachLine, jsonProcess };
