// What passes between the extension and the chat page.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { approvalChoices, answersFor, itemForPage, pageMessage } = require('../out/pageData');

const decisions = (options) => approvalChoices({ options }).map((choice) => choice.decision);

test('a request that names no choices gets the usual three, approving once last', () => {
  assert.deepEqual(decisions(undefined), ['decline', 'acceptForSession', 'accept']);
});

test("T3's own choices are used, with approving once moved to the end", () => {
  const options = [
    { decision: 'accept', label: 'Allow once' },
    { decision: 'acceptAlways', label: 'Always', warning: 'Careful' },
    { decision: 'decline', label: 'Deny' },
  ];
  assert.deepEqual(decisions(options), ['acceptAlways', 'decline', 'accept']);
  assert.equal(approvalChoices({ options })[0].warning, 'Careful');
});

test('no choice is added to a list that leaves one out', () => {
  assert.deepEqual(decisions([{ decision: 'decline', label: 'Decline' }]), ['decline']);
});

test('a list with nothing usable only lets you deny', () => {
  assert.deepEqual(decisions([{ decision: 'rm -rf', label: 'x' }, { label: 'y' }, 3]), ['decline']);
  assert.deepEqual(decisions([]), ['decline']);
});

test('answers are text, or a list for multiple choice', () => {
  const questions = [
    { id: 'a', question: 'Which?' },
    { id: 'b', question: 'More?', multiSelect: true },
    { id: 'c', question: 'Extra?', required: false },
  ];
  assert.deepEqual(answersFor(questions, { a: 'x', b: ['y', ' ', 4] }), { a: 'x', b: ['y'] });
});

test('a required question without an answer is refused, as is a question that is gone', () => {
  assert.throws(() => answersFor([{ id: 'a', question: 'Which?' }], { a: '  ' }), /Answer "Which\?" first/);
  assert.throws(() => answersFor([], {}), /no longer waiting/);
});

test('a page message keeps only fields of the expected kind', () => {
  const message = pageMessage({ type: 'decide', threadId: 5, requestId: 'q', decision: ['accept'] });
  assert.equal(message.type, 'decide');
  assert.equal(message.requestId, 'q');
  assert.equal(message.threadId, undefined);
  assert.equal(message.decision, undefined);
  assert.equal(pageMessage(null).type, '');
});

test('long output is cut, but what is being approved never is', () => {
  const long = 'x'.repeat(25_000);
  const drawn = itemForPage({ id: 'i', type: 'approval_request', status: 'running', prompt: long, output: long }, true);
  assert.equal(drawn.prompt.length, long.length);
  assert.ok(drawn.output.length < long.length && drawn.output.endsWith('open in T3 for the rest)'));
  assert.equal(drawn.choices.length, 3);
});

test('a request is only open while T3 waits and the item has not ended', () => {
  const item = { id: 'i', type: 'user_input_request', status: 'completed' };
  assert.equal(itemForPage(item, true).isPending, false);
  // The agent keeps working while this kind of question waits.
  assert.equal(itemForPage({ ...item, responseMode: 'message' }, true).isPending, true);
  assert.equal(itemForPage({ ...item, status: 'running' }, false).isPending, false);
});
