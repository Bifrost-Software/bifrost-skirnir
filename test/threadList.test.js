// How the thread list words its times, filters and draws.
const { test } = require('node:test');
const assert = require('node:assert/strict');

global.window = {};
global.document = require('./fakeDom');
require('../media/threadList');
const { ago, matching, draw } = global.window.skirnirThreadList;

const NOW = Date.parse('2026-12-12T12:00:00Z');
const before = (ms) => new Date(NOW - ms).toISOString();
const MIN = 60_000;

test('times are given in the shortest form', () => {
  assert.equal(ago(before(20_000), NOW), 'now');
  assert.equal(ago(before(59 * MIN), NOW), '59m');
  assert.equal(ago(before(60 * MIN), NOW), '1h');
  assert.equal(ago(before(23 * 60 * MIN), NOW), '23h');
  assert.equal(ago(before(3 * 24 * 60 * MIN), NOW), '3d');
  assert.equal(ago(before(14 * 24 * 60 * MIN), NOW), '2w');
  assert.equal(ago(before(65 * 24 * 60 * MIN), NOW), '2mo');
});

test('a time that cannot be read, or lies ahead, never breaks the list', () => {
  assert.equal(ago('soon', NOW), '');
  assert.equal(ago(before(-5 * MIN), NOW), 'now');
});

test('the search ignores case and surrounding spaces, and keeps the order', () => {
  const threads = [{ title: 'Fix Login' }, { title: 'Docs' }, { title: 'login page' }];
  assert.deepEqual(matching(threads, '  LOGIN '), [threads[0], threads[2]]);
  assert.equal(matching(threads, ''), threads);
});

const thread = (id, more) => ({ id, title: id, updatedAt: before(MIN), isPinned: false, hasRequest: false, isWorking: false, ...more });

test('pinned threads get their own heading and a thread that waits is marked', () => {
  const into = global.document.createElement('div');
  draw(into, [thread('a', { isPinned: true }), thread('b', { hasRequest: true })], { query: '', act: () => {} });
  const text = into.outline;
  assert.match(text, /Pinned/);
  assert.match(text, /Recent/);
  assert.match(text, /needs you/);
});

test('an empty list says why', () => {
  const into = global.document.createElement('div');
  draw(into, [thread('a')], { query: 'zzz', act: () => {} });
  assert.match(into.outline, /No thread matches/);
  draw(into, [], { query: '', act: () => {} });
  assert.match(into.outline, /No threads for this folder yet/);
});

const elements = (node) => (typeof node === 'string' ? [] : [node, ...node.children.flatMap(elements)]);

test('titles are added as text, never as markup', () => {
  const into = global.document.createElement('div');
  draw(into, [thread('<img src=x onerror=alert(1)>')], { query: '', act: () => {} });
  assert.equal(elements(into).filter((n) => n.tagName === 'IMG').length, 0);
  assert.ok(elements(into).some((n) => n.children.includes('<img src=x onerror=alert(1)>')));
});

test('threads of other folders sit under a heading for each folder', () => {
  const into = global.document.createElement('div');
  const away = (id, folder, more) => thread(id, { folder, ...more });
  draw(into, [thread('here')], { query: '', act: () => {}, elsewhere: [away('x1', 'alpha'), away('y1', 'beta'), away('x2', 'alpha')] });
  const headings = elements(into).filter((n) => n.className === 'thread-heading folder').map((n) => n.children[0]);
  assert.deepEqual(headings, ['alpha', 'beta']);
});

test('the search also matches a folder name, for other folders only', () => {
  const away = [{ title: 'Fix', folder: 'alpha' }, { title: 'Docs', folder: 'beta' }];
  assert.deepEqual(matching(away, 'alp', true), [away[0]]);
  assert.deepEqual(matching(away, 'alp'), []);
});

const { scoped, scopeChoices } = global.window.skirnirThreadList;

test('the project list shows this folder, every folder, or one other folder', () => {
  const here = [thread('h')];
  const away = [{ ...thread('a'), projectId: 'q' }, { ...thread('b'), projectId: 'r' }];
  assert.deepEqual(scoped(here, away, ''), { here, there: [] });
  assert.deepEqual(scoped(here, away, 'all'), { here, there: away });
  assert.deepEqual(scoped(here, away, 'q'), { here: [], there: [away[0]] });
});

test('the choices count each folder\'s threads and mark those that wait', () => {
  const away = [{ projectId: 'q', hasRequest: true }, { projectId: 'q', hasRequest: false }, { projectId: 'r', hasRequest: false }];
  const choices = scopeChoices([{ id: 'q', name: 'alpha' }, { id: 'r', name: 'beta' }], away, 'work');
  assert.deepEqual(choices, [
    { value: '', label: 'This folder (work)' },
    { value: 'all', label: 'All projects (3) ● 1 waiting' },
    { value: 'q', label: 'alpha (2) ● 1 waiting' },
    { value: 'r', label: 'beta (1)' },
  ]);
});

const { sections } = global.window.skirnirThreadList;

test('threads are sectioned: pinned, the rest, snoozed, settled', () => {
  const list = [
    thread('p', { isPinned: true, isSettled: true }),
    thread('r'),
    thread('s', { snoozedUntil: '2026-12-13T09:00:00Z' }),
    thread('d', { isSettled: true }),
    thread('both', { isSettled: true, snoozedUntil: '2026-12-13T09:00:00Z' }),
  ];
  const named = Object.fromEntries(sections(list).map(([heading, threads]) => [heading, threads.map((t) => t.id)]));
  assert.deepEqual(named, { Pinned: ['p'], Recent: ['r'], Snoozed: ['s', 'both'], Settled: ['d'] });
});

test('snoozed and settled threads get their own headings and buttons to undo it', () => {
  const into = global.document.createElement('div');
  const list = [thread('r'), thread('s', { snoozedUntil: '2026-12-13T09:00:00Z' }), thread('d', { isSettled: true })];
  draw(into, list, { query: '', act: () => {} });
  const text = into.outline;
  assert.match(text, /Snoozed/);
  assert.match(text, /Settled/);
  assert.doesNotMatch(text, /Recent/);
  assert.match(text, /codicon-bell"/);
  assert.match(text, /codicon-discard/);
  assert.match(text, /codicon-bell-slash/);
  assert.match(text, /codicon-check/);
});

test('every row has a fork button', () => {
  const into = global.document.createElement('div');
  draw(into, [thread('r'), thread('d', { isSettled: true })], { query: '', act: () => {} });
  assert.equal(into.outline.split('codicon-repo-forked').length - 1, 2);
});
