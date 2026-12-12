// What T3 records about its running server, and recognising the one we started.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { isRemembered, readRuntime } = require('../out/runtime');

function homeWith(content) {
  const home = mkdtempSync(join(tmpdir(), 'skirnir-runtime-'));
  mkdirSync(join(home, 'userdata'));
  if (content !== undefined) writeFileSync(join(home, 'userdata', 'server-runtime.json'), content);
  return home;
}

const valid = { origin: 'http://127.0.0.1:3773', pid: 42, startedAt: '2026-12-12T10:00:00Z', version: 1 };

test('the running server is read from its record', () => {
  const home = homeWith(JSON.stringify(valid));
  try {
    assert.deepEqual(readRuntime(home), { origin: valid.origin, pid: 42, startedAt: valid.startedAt });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('a missing, broken or incomplete record means no server', () => {
  for (const content of [undefined, '{nope', '[]', JSON.stringify({ ...valid, pid: '42' }), JSON.stringify({ ...valid, pid: 0 }), JSON.stringify({ ...valid, startedAt: undefined })]) {
    const home = homeWith(content);
    try {
      assert.equal(readRuntime(home), undefined);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }
});

test('only the very server we noted starting is ours', () => {
  const running = { origin: valid.origin, pid: 42, startedAt: valid.startedAt };
  assert.equal(isRemembered(running, { pid: 42, startedAt: valid.startedAt }), true);
  assert.equal(isRemembered(running, { pid: 42, startedAt: 'later' }), false, 'same process number, another server');
  assert.equal(isRemembered(running, { pid: 43, startedAt: valid.startedAt }), false);
  assert.equal(isRemembered(running, undefined), false);
  assert.equal(isRemembered(undefined, { pid: 42, startedAt: valid.startedAt }), false);
});

const { readServerVersion } = require('../out/runtime');

test('the version of the running server is read from its record', () => {
  for (const [content, expected] of [
    [JSON.stringify({ ...valid, serverVersion: '0.1.15' }), '0.1.15'],
    [JSON.stringify(valid), undefined],
    ['{nope', undefined],
    [undefined, undefined],
  ]) {
    const home = homeWith(content);
    try {
      assert.equal(readServerVersion(home), expected);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }
});
