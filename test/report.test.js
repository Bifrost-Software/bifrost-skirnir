// The link to a new bug report with the versions filled in.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { reportUrl } = require('../out/report');

const details = { skirnir: '0.11.0', t3: '0.1.15', editor: 'Visual Studio Code 1.99.0, win32 x64 (10.0.26300)' };

test('the link opens the bug form with the versions filled in', () => {
  const url = new URL(reportUrl(details));
  assert.equal(url.origin + url.pathname, 'https://github.com/Bifrost-Software/bifrost-skirnir/issues/new');
  assert.deepEqual(Object.fromEntries(url.searchParams), { template: 'bug.yml', ...details });
});

test('a T3 version that is not known is left for the person to fill in', () => {
  const url = new URL(reportUrl({ skirnir: '0.11.0', editor: 'Code' }));
  assert.equal(url.searchParams.has('t3'), false);
});

test('odd characters are encoded and the link stays short', () => {
  const url = reportUrl({ ...details, editor: 'Code & "Insiders" #1 ✓' });
  assert.equal(new URL(url).searchParams.get('editor'), 'Code & "Insiders" #1 ✓');
  assert.ok(url.length < 400);
});

test('every field it fills in is a field of the bug form', () => {
  const form = readFileSync(join(__dirname, '..', '.github', 'ISSUE_TEMPLATE', 'bug.yml'), 'utf8');
  const ids = [...form.matchAll(/^\s+id:\s*(\S+)/gm)].map((m) => m[1]);
  const filled = [...new URL(reportUrl(details)).searchParams.keys()].filter((k) => k !== 'template');
  for (const field of filled) assert.ok(ids.includes(field), `the form has no field ${field}`);
});
