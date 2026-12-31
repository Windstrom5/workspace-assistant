// Stands in for OpenCode in tests: Agent Client Protocol with one edit that needs a yes.
import { createInterface } from 'node:readline';

const put = (o) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...o })}\n`);
const update = (u) => put({ method: 'session/update', params: { sessionId: 's1', update: u } });
let prompt = 0;

createInterface({ input: process.stdin }).on('line', (line) => {
  const o = JSON.parse(line);
  if (o.method === 'initialize') put({ id: o.id, result: { protocolVersion: 1, agentCapabilities: {} } });
  else if (o.method === 'session/new') put({ id: o.id, result: { sessionId: 's1', configOptions: [{ id: 'model', category: 'model', currentValue: 'one', options: [{ value: 'one', name: 'One' }, { value: 'two', name: 'Two' }] }] } });
  else if (o.method === 'session/prompt') {
    prompt = o.id;
    update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Editing.' } });
    const toolCall = { toolCallId: 'e1', kind: 'edit', title: 'a.txt', rawInput: { filePath: 'a.txt' }, content: [{ type: 'diff', path: 'a.txt', oldText: 'old', newText: 'new' }] };
    put({ id: 'p1', method: 'session/request_permission', params: { sessionId: 's1', toolCall, options: [{ optionId: 'y', kind: 'allow_once' }, { optionId: 'n', kind: 'reject_once' }] } });
  } else if (o.id === 'p1') {
    const yes = o.result.outcome.optionId === 'y';
    update({ sessionUpdate: 'tool_call_update', toolCallId: 'e1', status: yes ? 'completed' : 'failed' });
    put({ id: prompt, result: { stopReason: 'end_turn' } });
  }
});
