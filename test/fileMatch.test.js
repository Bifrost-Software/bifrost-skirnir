const { test } = require('node:test');
const assert = require('node:assert/strict');
const { matchFiles } = require('../out/fileMatch');

const PATHS = ['src/chat.ts', 'src/chatActions.ts', 'README.md', 'test/chat.test.js', 'docs/notes/chat-design.md', 'src/live.ts'];

test('files whose name starts with the query come first, then names, then paths', () => {
  assert.deepEqual(matchFiles(PATHS, 'chat'), ['src/chat.ts', 'test/chat.test.js', 'src/chatActions.ts', 'docs/notes/chat-design.md']);
  assert.deepEqual(matchFiles(PATHS, 'notes'), ['docs/notes/chat-design.md']);
  assert.deepEqual(matchFiles(PATHS, 'src/l'), ['src/live.ts']);
});

test('case and slashes do not matter, and nothing matching gives nothing', () => {
  assert.deepEqual(matchFiles(PATHS, 'READme'), ['README.md']);
  assert.deepEqual(matchFiles(PATHS, 'src\\live'), ['src/live.ts']);
  assert.deepEqual(matchFiles(PATHS, 'zzz'), []);
});

test('an empty query gives the first few, and the limit holds', () => {
  assert.deepEqual(matchFiles(PATHS, '', 2), ['src/chat.ts', 'src/chatActions.ts']);
  assert.equal(matchFiles(PATHS, 'c', 3).length, 3);
});
