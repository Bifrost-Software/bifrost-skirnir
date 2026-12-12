const test = require('node:test');
const assert = require('node:assert');
const { sidesOfDiff, sidesOfChange } = require('../out/diff');

const DIFF = [
  'diff --git a/a.txt b/a.txt',
  'index 111..222 100644',
  '--- a/a.txt',
  '+++ b/a.txt',
  '@@ -1,3 +1,3 @@',
  ' one',
  '-two',
  '+TWO',
  ' three',
  '@@ -10,2 +10,3 @@',
  ' ten',
  '+ten and a half',
  ' eleven',
].join('\n');

test('a unified diff gives the old and the new side', () => {
  const sides = sidesOfDiff(DIFF);
  assert.ok(sides.before.includes('two') && !sides.before.includes('TWO'));
  assert.ok(sides.after.includes('TWO') && !sides.after.includes('two\n'));
  assert.ok(sides.after.includes('ten and a half') && !sides.before.includes('ten and a half'));
  assert.strictEqual(sides.before.split('\n').length, sides.after.split('\n').length - 1);
});

test('a new file has nothing before, a deleted file nothing after', () => {
  const added = sidesOfDiff('@@ -0,0 +1,2 @@\n+a\n+b');
  assert.ok(!added.before.includes('a') && added.after.endsWith('a\nb'));
  const gone = sidesOfDiff('@@ -1,2 +0,0 @@\n-a\n-b');
  assert.ok(gone.before.endsWith('a\nb') && !gone.after.includes('a'));
});

test('a missing newline marker and lost context spaces are tolerated', () => {
  const sides = sidesOfDiff('@@ -1,3 +1,3 @@\n a\n\n-b\n\\ No newline at end of file\n+c\n');
  assert.ok(sides.before.includes('b') && sides.after.includes('c'));
});

test('text without a hunk gives nothing', () => {
  assert.strictEqual(sidesOfDiff('just words'), undefined);
  assert.strictEqual(sidesOfDiff(''), undefined);
});

test('a change falls back to the text before and after', () => {
  assert.deepStrictEqual(sidesOfChange({ oldStr: 'a', newStr: 'b' }), { before: 'a', after: 'b' });
  assert.strictEqual(sidesOfChange({ oldStr: 'a', newStr: 'a' }), undefined);
  assert.strictEqual(sidesOfChange({}), undefined);
  assert.ok(sidesOfChange({ diffStr: DIFF, oldStr: 'x', newStr: 'y' }).before.includes('two'));
});
