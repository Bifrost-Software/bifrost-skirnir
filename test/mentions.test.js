const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mentionRequests, withThreadMentions, linkLabel } = require('../out/mentions');

const known = new Map([['T-1', 'Fix login'], ['T-2', 'Notes [old]']]);

test('an @title of a mentioned thread becomes a link, with a record for it', () => {
  const { text, records } = withThreadMentions('see @Fix login for why', [{ threadId: 'T-1' }], known, 'env1');
  assert.equal(text, 'see [Fix login](t3-context://v1/thread/thread_t-1) for why');
  assert.deepEqual(records, [
    { version: 1, contextId: 'thread_t-1', kind: 'thread', label: 'Fix login', environmentId: 'env1', threadId: 'T-1', title: 'Fix login' },
  ]);
});

test('a mention that was edited away, or for an unknown thread, or twice, adds nothing', () => {
  assert.deepEqual(withThreadMentions('no mention', [{ threadId: 'T-1' }], known, 'e').records, []);
  assert.deepEqual(withThreadMentions('@Fix login', [{ threadId: 'nope' }], known, 'e').records, []);
  assert.equal(withThreadMentions('@Fix login @Fix login', [{ threadId: 'T-1' }, { threadId: 'T-1' }], known, 'e').records.length, 1);
  assert.deepEqual(withThreadMentions('@Fix login', [{ threadId: 'T-1' }], known, undefined).records, []);
});

test('only whole words count, and brackets in a title do not end the link', () => {
  assert.equal(withThreadMentions('x@Fix login and @Fix logins', [{ threadId: 'T-1' }], known, 'e').records.length, 0);
  const { text } = withThreadMentions('@Notes [old]', [{ threadId: 'T-2' }], known, 'e');
  assert.equal(text, '[Notes old](t3-context://v1/thread/thread_t-2)');
  assert.equal(linkLabel('[]'), 'thread');
});

test('the page list is read with care', () => {
  assert.deepEqual(mentionRequests([{ threadId: 'a' }, { threadId: 3 }, 'x', null]), [{ threadId: 'a' }]);
  assert.deepEqual(mentionRequests('nope'), []);
});
