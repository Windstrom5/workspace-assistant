// Stands in for Codex in tests: its app-server with one command that needs a yes.
import { createInterface } from 'node:readline';

const put = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const command = { id: 'c1', type: 'commandExecution', command: "/bin/bash -lc 'git status'" };

createInterface({ input: process.stdin }).on('line', (line) => {
  const o = JSON.parse(line);
  if (o.method === 'initialize') put({ id: o.id, result: {} });
  else if (o.method === 'account/read') put({ id: o.id, result: { account: { type: 'test' } } });
  else if (o.method === 'model/list') put({ id: o.id, result: { data: [{ model: 'm1', displayName: 'M1' }] } });
  else if (o.method === 'thread/start') put({ id: o.id, result: { thread: { id: 'th1' }, model: 'm1' } });
  else if (o.method === 'turn/start') {
    put({ id: o.id, result: { turn: { id: 't1' } } });
    put({ method: 'item/started', params: { threadId: 'th1', item: command } });
    put({ id: 'r1', method: 'item/commandExecution/requestApproval', params: { threadId: 'th1', itemId: 'c1', command: command.command } });
  } else if (o.id === 'r1') {
    const yes = o.result.decision === 'accept';
    put({ method: 'item/completed', params: { threadId: 'th1', item: { ...command, status: yes ? 'completed' : 'declined', exitCode: 0, aggregatedOutput: 'clean' } } });
    put({ method: 'item/completed', params: { threadId: 'th1', item: { id: 'x1', type: 'agentMessage', text: 'All done.' } } });
    put({ method: 'turn/completed', params: { threadId: 'th1', turn: { id: 't1', status: 'completed' } } });
  }
});
