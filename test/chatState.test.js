// What the chat page is sent, and which server and folder the chat takes to be the same.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { pageState } = require('../out/chatState');
const { ShellState, ThreadState } = require('../out/live');
const { samePath, serverKey } = require('../out/t3env');

const project = { id: 'p', workspaceRoot: '/work' };
const listed = { id: 't', projectId: 'p', title: 'T', updatedAt: '1', archivedAt: null, activeRunId: null, pendingRuntimeRequest: null };

function source(more) {
  const shell = new ShellState();
  shell.apply({ kind: 'snapshot', snapshot: { threads: [listed], projects: [project] } });
  return { screen: { name: 'chat' }, project, shell, thread: new ThreadState(), models: [], pending: [], ...more };
}

test('a screen other than the chat carries nothing else', () => {
  assert.deepEqual(pageState(source({ screen: { name: 'connect' } })), { screen: { name: 'connect' } });
});

test('only the newest items are sent', () => {
  const thread = new ThreadState();
  const turnItems = Array.from({ length: 201 }, (_, i) => ({ id: `i${i}`, ordinal: i, type: 'x', status: 's' }));
  thread.apply({ kind: 'snapshot', projection: { turnItems } });
  const state = pageState(source({ thread, threadId: 't' }));
  assert.equal(state.items.length, 200);
  assert.equal(state.items[0].id, 'i1');
  assert.equal(state.hasEarlier, true);
  assert.equal(state.isLoading, false);
});

test('building the state changes nothing, even for a thread that is no longer listed', () => {
  const given = source({ threadId: 'gone' });
  const state = pageState(given);
  assert.equal(state.threadId, 'gone');
  assert.equal(state.picker, undefined);
  assert.equal(state.isLoading, true);
  assert.equal(given.threadId, 'gone');
  assert.deepEqual(state.threads, [{ id: 't', title: 'T', hasRequest: false, isWorking: false }]);
});

test('folders match however their path is written', () => {
  assert.equal(samePath('C:\\work\\a\\', 'C:/work/a'), true);
  assert.equal(samePath('/work/a', '/work/b'), false);
});

test('a server elsewhere is known by its address', async () => {
  assert.equal(await serverKey('https://t3.example.test'), 'https://t3.example.test');
});
