// The open thread and the thread list, as kept up to date from T3's streams.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { ShellState, ThreadState } = require('../out/live');

const item = (id, ordinal, runId = null) => ({ id, ordinal, runId, type: 'assistant_message', status: 'completed' });
const run = (id, ordinal, status) => ({ id, ordinal, status });
const event = (type, payload) => ({ kind: 'event', event: { type, payload } });
const loaded = (projection) => {
  const state = new ThreadState();
  state.apply({ kind: 'snapshot', projection });
  return state;
};
const ids = (list) => list.map((entry) => entry.id);

test('items are listed oldest first, without rolled back turns or bad entries', () => {
  const state = loaded({
    turnItems: [item('b', 2), item('a', 1), item('gone', 3, 'r'), { id: 'bad' }],
    runs: [run('r', 1, 'rolled_back')],
  });
  assert.equal(state.isLoaded, true);
  assert.deepEqual(ids(state.list()), ['a', 'b']);
});

test('later events add and replace items', () => {
  const state = loaded({ turnItems: [item('a', 1)] });
  state.apply(event('turn-item.updated', { ...item('a', 1), status: 'failed' }));
  state.apply(event('turn-item.updated', item('b', 2)));
  assert.deepEqual(ids(state.list()), ['a', 'b']);
  assert.equal(state.list()[0].status, 'failed');
});

test('output fetched on request stays when the item is updated again', () => {
  const state = loaded({ turnItems: [{ ...item('a', 1), outputOmitted: true }] });
  state.keepOutput('a', 'all of it');
  state.apply(event('turn-item.updated', { ...item('a', 1), outputOmitted: true }));
  assert.equal(state.list()[0].output, 'all of it');
  assert.equal(state.list()[0].outputOmitted, false);
});

test('the active run is the working one, ahead of any queued', () => {
  const state = loaded({ runs: [run('queued', 1, 'queued'), run('now', 2, 'running'), run('old', 0, 'completed')] });
  assert.equal(state.activeRunId, 'now');
  state.apply(event('run.updated', run('now', 2, 'completed')));
  assert.equal(state.activeRunId, 'queued');
});

test('a request waits until T3 says otherwise', () => {
  const state = loaded({ runtimeRequests: [{ id: 'q', status: 'pending' }] });
  assert.equal(state.isPending('q'), true);
  state.apply(event('runtime-request.updated', { id: 'q', status: 'resolved' }));
  assert.equal(state.isPending('q'), false);
});

const thread = (id, updatedAt, more) => ({ id, projectId: 'p', title: id, updatedAt, archivedAt: null, ...more });
const snapshot = (threads, projects, more) => ({ kind: 'snapshot', snapshot: { threads, projects }, ...more });

test("a project's threads are newest first, without archived, deleted or subagent ones", () => {
  const shell = new ShellState();
  shell.apply(
    snapshot(
      [
        thread('old', '1'),
        thread('new', '2'),
        thread('archived', '3', { archivedAt: 'x' }),
        thread('deleted', '4', { deletedAt: 'x' }),
        thread('sub', '5', { lineage: { relationshipToParent: 'subagent' } }),
      ],
      [{ id: 'p', workspaceRoot: '/work' }]
    )
  );
  assert.deepEqual(ids(shell.threadsOf('p')), ['new', 'old']);
});

test('a second snapshot with only project details keeps the threads', () => {
  const shell = new ShellState();
  shell.apply(snapshot([thread('a', '1')], []));
  shell.apply(snapshot(undefined, [{ id: 'p', workspaceRoot: '/work' }], { resolvedRepositoryIdentityRoots: true }));
  assert.deepEqual(ids(shell.threadsOf('p')), ['a']);
  assert.equal(shell.projects.size, 1);
  shell.apply({ kind: 'thread.removed', threadId: 'a' });
  assert.deepEqual(shell.threadsOf('p'), []);
});

test('the working count covers every project and leaves out archived and deleted threads', () => {
  const shell = new ShellState();
  const make = (id, projectId, more) => ({ ...thread(id, '1', more), projectId });
  shell.apply({
    kind: 'snapshot',
    snapshot: {
      threads: [
        make('a', 'p', { activeRunId: 'r' }),
        make('b', 'other', { activeRunId: 'r' }),
        make('c', 'p', { activeRunId: null }),
        make('d', 'p', { activeRunId: 'r', archivedAt: 'x' }),
        make('e', 'p', { activeRunId: 'r', deletedAt: 'x' }),
      ],
      projects: [],
    },
  });
  assert.equal(shell.workingCount(), 2);
});

test('the threads of every project are listed together, newest first, without archived ones', () => {
  const shell = new ShellState();
  const make = (id, projectId, updatedAt, more) => ({ ...thread(id, updatedAt, more), projectId });
  shell.apply({ kind: 'snapshot', snapshot: { threads: [make('a', 'p', '1'), make('b', 'q', '3'), make('c', 'q', '2', { archivedAt: 'x' })], projects: [] } });
  assert.deepEqual(shell.visibleThreads().map((t) => t.id), ['b', 'a']);
});

test('queued messages are listed in the order T3 sends them, apart from the log', () => {
  const state = loaded({
    turnItems: [item('a', 1, 'r1'), { ...item('u', 5, 'q1'), type: 'user_message' }],
    runs: [
      { ...run('r1', 1, 'running') },
      { ...run('q2', 3, 'queued'), userMessageId: 'm2', queuePosition: 1 },
      { ...run('q1', 2, 'queued'), userMessageId: 'm1', queuePosition: 2, queueHeld: true },
    ],
    messages: [{ id: 'm1', text: 'first' }, { id: 'm2', text: 'second' }],
  });
  assert.deepEqual(
    state.queue().map((q) => [q.runId, q.text, q.isHeld]),
    [['q2', 'second', false], ['q1', 'first', true]]
  );
  assert.deepEqual(ids(state.list()), ['a']);
  state.apply(event('message.updated', { id: 'm2', text: 'second, edited' }));
  state.apply(event('run.updated', { ...run('q2', 3, 'running') }));
  assert.deepEqual(state.queue().map((q) => q.runId), ['q1']);
});
