// Which of an agent's items the chat shows.
const { test } = require('node:test');
const assert = require('node:assert/strict');

global.window = {};
require('../media/activity');
const { MODES, visible } = global.window.skirnirActivity;

const item = (id, type, status) => ({ id, type, ...(status ? { status } : {}) });
const items = [
  item('u1', 'user_message'),
  item('a1', 'assistant_message'),
  item('r1', 'reasoning', 'completed'),
  item('c1', 'command_execution', 'completed'),
  item('c2', 'command_execution', 'failed'),
  item('c3', 'command_execution', 'running'),
  item('t1', 'dynamic_tool', 'completed'),
  item('f1', 'file_change'),
  item('q1', 'approval_request'),
  item('n1', 'system_notice'),
  item('a2', 'assistant_message'),
  item('u2', 'user_message'),
  item('a3', 'assistant_message'),
];
const ids = (list) => list.map((i) => i.id);

test('everything is shown unless a choice says otherwise, even an unknown choice', () => {
  assert.deepEqual(ids(visible(items, 'all')), ids(items));
  assert.deepEqual(ids(visible(items, 'nonsense')), ids(items));
  assert.deepEqual(MODES.map((m) => m.value), ['all', 'successful', 'calls', 'zen']);
});

test('hiding successful calls keeps the failed and the running ones', () => {
  assert.deepEqual(ids(visible(items, 'successful')), ['u1', 'a1', 'r1', 'c2', 'c3', 'q1', 'n1', 'a2', 'u2', 'a3']);
});

test('hiding all calls keeps failures, approvals, notices and what the agent says', () => {
  assert.deepEqual(ids(visible(items, 'calls')), ['u1', 'a1', 'r1', 'c2', 'q1', 'n1', 'a2', 'u2', 'a3']);
});

test('zen keeps your messages and only the last reply of each turn, with approvals and failures', () => {
  assert.deepEqual(ids(visible(items, 'zen')), ['u1', 'c2', 'q1', 'n1', 'a2', 'u2', 'a3']);
});

test('choosing a view never changes the items given', () => {
  const before = JSON.stringify(items);
  for (const m of MODES) visible(items, m.value);
  assert.equal(JSON.stringify(items), before);
});
