// What the message box offers after "/" and "$", and what T3 lists as commands and skills.
const { test } = require('node:test');
const assert = require('node:assert/strict');

global.window = {};
require('../media/complete');
const { suggest, apply } = global.window.skirnirComplete;
const { toolsFrom } = require('../out/live');

const tools = {
  commands: [
    { name: 'compact', description: 'Summarize the conversation', hint: 'Optional instructions' },
    { name: 'clear' },
    { name: 'model' },
  ],
  skills: [
    { name: 'review', label: 'Code Review', description: 'Review a diff' },
    { name: 'deploy', label: 'deploy' },
  ],
};
const labels = (found) => found?.items.map((i) => i.label);

test('a slash at the start of the message offers the commands that match', () => {
  assert.deepEqual(labels(suggest('/', 1, tools)), ['/compact', '/clear', '/model']);
  assert.deepEqual(labels(suggest('/c', 2, tools)), ['/compact', '/clear']);
  assert.deepEqual(labels(suggest('/COMP', 5, tools)), ['/compact']);
  const [first] = suggest('/compact', 8, tools).items;
  assert.deepEqual(first, { insert: '/compact ', label: '/compact', detail: 'Optional instructions · Summarize the conversation' });
});

test('a command is only offered as the first word of the message', () => {
  assert.equal(suggest('fix this /compact', 17, tools), null);
  assert.equal(suggest('/compact now', 12, tools), null);
  assert.equal(suggest('line one\n/c', 11, tools), null);
});

test('a dollar sign offers skills on any line, by name or label', () => {
  assert.deepEqual(labels(suggest('use $re', 7, tools)), ['$Code Review']);
  assert.deepEqual(labels(suggest('first\nthen $', 12, tools)), ['$Code Review', '$deploy']);
  assert.equal(suggest('price is 5$', 11, tools), null);
  assert.equal(suggest('cost$re', 7, tools), null);
  assert.equal(suggest('use $nothing', 12, tools), null);
});

test('only what is before the cursor counts', () => {
  assert.deepEqual(labels(suggest('/c more text', 2, tools)), ['/compact', '/clear']);
});

test('an agent with no tools offers nothing, and at most eight entries are shown', () => {
  assert.equal(suggest('/', 1, undefined), null);
  assert.equal(suggest('/', 1, { commands: [], skills: [] }), null);
  const many = { commands: Array.from({ length: 20 }, (_, i) => ({ name: `c${i}` })) };
  assert.equal(suggest('/', 1, many).items.length, 8);
});

test('choosing an entry replaces what was typed and leaves the cursor after it', () => {
  const slash = suggest('/co', 3, tools);
  assert.deepEqual(apply('/co', 3, slash.from, slash.items[0].insert), { text: '/compact ', caret: 9 });
  const skill = suggest('use $re and more', 7, tools);
  assert.deepEqual(apply('use $re and more', 7, skill.from, skill.items[0].insert), { text: 'use $review and more', caret: 11 });
});

test('T3 lists each agent\'s commands and enabled skills', () => {
  const config = {
    providers: [
      {
        instanceId: 'a',
        slashCommands: [{ name: 'compact', description: 'Summarize', input: { hint: 'Optional' } }, { name: '  ' }, 7],
        skills: [
          { name: 'review', displayName: 'Code Review', shortDescription: 'Short', description: 'Long', enabled: true },
          { name: 'off', enabled: false },
          { name: 'plain', description: 'Only long' },
        ],
      },
      { instanceId: 'b', slashCommands: [], skills: [] },
      { instanceId: 'c', enabled: false, slashCommands: [{ name: 'hidden' }] },
      { instanceId: 'd', auth: { status: 'unauthenticated' }, slashCommands: [{ name: 'hidden' }] },
    ],
  };
  assert.deepEqual(toolsFrom(config), {
    a: {
      commands: [{ name: 'compact', description: 'Summarize', hint: 'Optional' }],
      skills: [
        { name: 'review', label: 'Code Review', description: 'Short' },
        { name: 'plain', label: 'plain', description: 'Only long' },
      ],
    },
  });
  assert.deepEqual(toolsFrom(undefined), {});
});

test('"@" offers the files found for what was typed, and only for that query', () => {
  const { fileQuery } = global.window.skirnirComplete;
  assert.equal(fileQuery('look at @src/ch', 15), 'src/ch');
  assert.equal(fileQuery('mail me@home', 12), null);
  assert.equal(fileQuery('no mention', 10), null);
  const found = { query: 'ch', files: ['src/chat.ts', 'test/chat.test.js'] };
  const offer = suggest('see @ch', 7, {}, found);
  assert.equal(offer.from, 4);
  assert.deepEqual(offer.items.map((i) => [i.label, i.insert]), [['chat.ts', '@src/chat.ts '], ['chat.test.js', '@test/chat.test.js ']]);
  assert.equal(suggest('see @cha', 8, {}, found), null);
  assert.equal(suggest('see @ch', 7, {}), null);
  assert.equal(apply('see @ch', 7, offer.from, offer.items[0].insert).text, 'see @src/chat.ts ');
});

test('"@" also offers threads whose title has what was typed', () => {
  const threads = [{ id: 't1', title: 'Fix login bug' }, { id: 't2', title: 'Notes' }];
  const found = { query: 'log', files: ['src/login.ts'] };
  const offer = suggest('see @log', 8, {}, found, threads);
  assert.deepEqual(offer.items.map((i) => [i.label, i.threadId]), [['Fix login bug', 't1'], ['login.ts', undefined]]);
  assert.equal(offer.items[0].insert, '@Fix login bug ');
  assert.equal(suggest('see @', 5, {}, { query: '', files: [] }, threads), null);
});
