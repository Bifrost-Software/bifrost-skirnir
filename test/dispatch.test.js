// How a message to an open thread is handed to T3.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { dispatchModeFor } = require('../out/dispatch');

test('a message to an idle thread starts a run, whatever was asked for', () => {
  assert.deepEqual(dispatchModeFor(undefined, undefined), { type: 'start_immediately' });
  assert.deepEqual(dispatchModeFor(undefined, 'steer'), { type: 'start_immediately' });
});

test('while the agent works a message is queued, unless it is steered into the running turn', () => {
  assert.deepEqual(dispatchModeFor('run-1', undefined), { type: 'queue_after_active' });
  assert.deepEqual(dispatchModeFor('run-1', 'anything else'), { type: 'queue_after_active' });
  assert.deepEqual(dispatchModeFor('run-1', 'steer'), { type: 'steer_active', targetRunId: 'run-1' });
});
