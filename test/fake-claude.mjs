// Stands in for Claude Code in tests: one text, one command that needs a yes, one closing text.
import { createInterface } from 'node:readline';

const put = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const say = (id, text) => {
  put({ type: 'stream_event', event: { type: 'message_start', message: { id } } });
  put({ type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'text' } } });
  for (const w of text.split(/(?<= )/)) put({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: w } } });
  put({ type: 'assistant', message: { id, content: [{ type: 'text', text }], usage: { input_tokens: 1200 } } });
};
let turn = 0;

createInterface({ input: process.stdin }).on('line', (line) => {
  const o = JSON.parse(line);
  if (o.type === 'user') {
    turn += 1;
    put({ type: 'system', subtype: 'init', session_id: 'fake-session', model: 'fake-model' });
    say(`a${turn}`, 'I will **check** the folder first.');
    put({ type: 'assistant', message: { id: `b${turn}`, content: [{ type: 'tool_use', id: `tool${turn}`, name: 'Bash', input: { command: 'git status' } }] } });
    put({ type: 'control_request', request_id: `ask${turn}`, request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'git status' }, permission_suggestions: [{ type: 'addRules' }] } });
  } else if (o.type === 'control_response') {
    const r = o.response.response, yes = r.behavior === 'allow' && r.updatedInput.command === 'git status';
    put({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `tool${turn}`, is_error: !yes, content: yes ? 'clean' : 'denied' }] } });
    say(`c${turn}`, yes ? 'Everything is clean.' : 'I left it alone.');
    put({ type: 'result', subtype: 'success', is_error: false });
  } else if (o.type === 'control_request' && o.request.subtype === 'interrupt') {
    put({ type: 'result', subtype: 'error_during_execution', is_error: true });
  }
});
