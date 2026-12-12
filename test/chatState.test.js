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
  assert.equal(state.earlier, 1);
  assert.equal(state.isLoading, false);
});

test('building the state changes nothing, even for a thread that is no longer listed', () => {
  const given = source({ threadId: 'gone' });
  const state = pageState(given);
  assert.equal(state.threadId, 'gone');
  assert.equal(state.picker, undefined);
  assert.equal(state.isLoading, true);
  assert.equal(given.threadId, 'gone');
  assert.deepEqual(state.threads, [{ id: 't', title: 'T', projectId: 'p', folder: 'work', updatedAt: '1', isPinned: false, isSettled: false, snoozedUntil: null, hasRequest: false, isWorking: false }]);
});

test('folders match however their path is written', () => {
  assert.equal(samePath('C:\\work\\a\\', 'C:/work/a'), true);
  assert.equal(samePath('/work/a', '/work/b'), false);
});

test('a server elsewhere is known by its address', async () => {
  assert.equal(await serverKey('https://t3.example.test'), 'https://t3.example.test');
});

test('pinned threads come first, then the rest newest first', () => {
  const shell = new ShellState();
  const make = (id, updatedAt, pinnedAt) => ({ ...listed, id, title: id, updatedAt, pinnedAt });
  shell.apply({ kind: 'snapshot', snapshot: { threads: [make('old', '1', null), make('new', '3', null), make('pin', '2', 'x')], projects: [project] } });
  const state = pageState({ screen: { name: 'chat' }, project, shell, thread: new ThreadState(), models: [], pending: [] });
  assert.deepEqual(state.threads.map((t) => [t.id, t.isPinned]), [['pin', true], ['new', false], ['old', false]]);
});

const { folderName } = require('../out/chatState');

test('folders are called by the last part of their path', () => {
  assert.equal(folderName('C:\\Dev\\plugins\\T3\\'), 'T3');
  assert.equal(folderName('/home/me/app'), 'app');
  assert.equal(folderName(undefined), 'Unknown folder');
  assert.equal(folderName('/'), 'Unknown folder');
});

test('threads of other folders are sent apart, with their folder, and can be the open one', () => {
  const shell = new ShellState();
  const make = (id, projectId, updatedAt) => ({ ...listed, id, projectId, title: id, updatedAt });
  shell.apply({
    kind: 'snapshot',
    snapshot: {
      threads: [make('here', 'p', '1'), make('away1', 'q', '3'), make('away2', 'q', '2'), make('lost', 'gone', '4')],
      projects: [project, { id: 'q', workspaceRoot: 'C:\\Dev\\other' }],
    },
  });
  const state = pageState({ screen: { name: 'chat' }, project, shell, thread: new ThreadState(), models: [], pending: [], threadId: 'away1' });
  assert.deepEqual(state.threads.map((t) => t.id), ['here']);
  assert.deepEqual(state.elsewhere.map((t) => [t.id, t.folder]), [['lost', 'Unknown folder'], ['away1', 'other'], ['away2', 'other']]);
});

test('only the newest threads of other folders are sent', () => {
  const shell = new ShellState();
  const many = Array.from({ length: 150 }, (_, i) => ({ ...listed, id: `t${i}`, projectId: 'q', updatedAt: String(1000 + i) }));
  shell.apply({ kind: 'snapshot', snapshot: { threads: many, projects: [project, { id: 'q', workspaceRoot: '/other' }] } });
  const state = pageState({ screen: { name: 'chat' }, project, shell, thread: new ThreadState(), models: [], pending: [] });
  assert.equal(state.elsewhere.length, 100);
  assert.equal(state.elsewhere[0].id, 't149');
});

test('each other folder keeps its own newest threads', () => {
  const shell = new ShellState();
  const make = (projectId, n) => Array.from({ length: n }, (_, i) => ({ ...listed, id: `${projectId}${i}`, projectId, updatedAt: String(1000 + i) }));
  const projects = [project, { id: 'q', workspaceRoot: '/a/q' }, { id: 'r', workspaceRoot: '/a/r' }];
  shell.apply({ kind: 'snapshot', snapshot: { threads: [...make('q', 150), ...make('r', 3)], projects } });
  const state = pageState({ screen: { name: 'chat' }, project, shell, thread: new ThreadState(), models: [], pending: [] });
  assert.equal(state.elsewhere.filter((t) => t.projectId === 'q').length, 100);
  assert.equal(state.elsewhere.filter((t) => t.projectId === 'r').length, 3);
});

const { projectsForPage } = require('../out/chatState');

test('the project list holds the other folders that have threads, by name', () => {
  const shell = new ShellState();
  const make = (id, projectId) => ({ ...listed, id, projectId });
  const projects = [project, { id: 'b', workspaceRoot: 'C:\\Dev\\beta' }, { id: 'a', workspaceRoot: 'C:\\Dev\\alpha' }, { id: 'empty', workspaceRoot: '/none' }];
  shell.apply({ kind: 'snapshot', snapshot: { threads: [make('1', 'p'), make('2', 'b'), make('3', 'a'), make('4', 'gone')], projects } });
  const names = projectsForPage(shell.visibleThreads(), shell, 'p').map((p) => [p.id, p.name]);
  assert.deepEqual(names, [['a', 'alpha'], ['b', 'beta']]);
});

test('two folders with the same name are told apart by the folder above', () => {
  const shell = new ShellState();
  const make = (id, projectId) => ({ ...listed, id, projectId });
  const projects = [project, { id: 'x', workspaceRoot: '/work/app' }, { id: 'y', workspaceRoot: '/play/app' }];
  shell.apply({ kind: 'snapshot', snapshot: { threads: [make('1', 'x'), make('2', 'y')], projects } });
  const names = projectsForPage(shell.visibleThreads(), shell, 'p').map((p) => p.name);
  assert.deepEqual(names, ['play/app', 'work/app']);
});

test('the page is told which folder is "this folder"', () => {
  const shell = new ShellState();
  shell.apply({ kind: 'snapshot', snapshot: { threads: [], projects: [{ id: 'p', workspaceRoot: 'C:\\Dev\\work' }] } });
  const state = pageState({ screen: { name: 'chat' }, project: { id: 'p', workspaceRoot: 'C:\\Dev\\work' }, shell, thread: new ThreadState(), models: [], pending: [] });
  assert.equal(state.folder, 'work');
});

test('a thread settled or snoozed in T3 is passed on as such, and a snooze that ran out is not', () => {
  const NOW = Date.parse('2026-12-12T12:00:00Z');
  const make = (id, more) => ({ ...listed, id, ...more });
  const shell = new ShellState();
  const { threadsForPage } = require('../out/chatState');
  const list = threadsForPage(
    [
      make('settled', { settledAt: '2026-12-10T00:00:00Z' }),
      make('asleep', { snoozedUntil: '2026-12-13T09:00:00Z' }),
      make('awake', { snoozedUntil: '2026-12-12T11:00:00Z' }),
      make('plain', {}),
    ],
    shell,
    NOW
  );
  assert.deepEqual(list.map((t) => [t.id, t.isSettled, t.snoozedUntil]), [
    ['settled', true, null],
    ['asleep', false, '2026-12-13T09:00:00Z'],
    ['awake', false, null],
    ['plain', false, null],
  ]);
});

test('each request for earlier items shows another step of them, and never fewer than the first step', () => {
  const thread = new ThreadState();
  const turnItems = Array.from({ length: 450 }, (_, i) => ({ id: `i${i}`, ordinal: i, type: 'x', status: 's' }));
  thread.apply({ kind: 'snapshot', projection: { turnItems } });
  const at = (shown) => pageState(source({ thread, threadId: 't', shown }));
  assert.deepEqual([at(undefined).items.length, at(undefined).earlier], [200, 250]);
  assert.deepEqual([at(400).items.length, at(400).earlier], [400, 50]);
  assert.deepEqual([at(600).items.length, at(600).earlier], [450, 0]);
  assert.equal(at(10).items.length, 200);
  assert.equal(at(400).items[0].id, 'i50');
});
