// Colouring of code in answers.
const { test } = require('node:test');
const assert = require('node:assert/strict');

global.window = {};
require('../media/highlight');
const { tokens } = global.window.skirnirHighlight;

const kinds = (code, language) => tokens(code, language).filter((t) => t.type).map((t) => [t.type, t.text]);

test('JavaScript: keywords, strings, numbers, comments, constants, types and calls', () => {
  assert.deepEqual(kinds("const x = 42; // note\nreturn new Map('a', true)", 'ts'), [
    ['keyword', 'const'],
    ['number', '42'],
    ['comment', '// note'],
    ['keyword', 'return'],
    ['keyword', 'new'],
    ['type', 'Map'],
    ['string', "'a'"],
    ['constant', 'true'],
  ]);
  assert.deepEqual(kinds('foo(1)', 'js'), [['function', 'foo'], ['number', '1']]);
});

test('what is tokenised joins back into the same text, and plain text stays plain', () => {
  const code = 'def f(x):\n    return "a" + \'b\'  # c\n';
  assert.equal(tokens(code, 'python').map((t) => t.text).join(''), code);
  assert.deepEqual(tokens('anything', 'nosuchlanguage'), [{ type: null, text: 'anything' }]);
  assert.deepEqual(tokens('x', undefined), [{ type: null, text: 'x' }]);
});

test('Python triple quotes and hash comments; shell variables', () => {
  assert.deepEqual(kinds('"""doc\nmore""" # c', 'py'), [['string', '"""doc\nmore"""'], ['comment', '# c']]);
  assert.deepEqual(kinds('if [ -n "$HOME" ]; then echo ${X}; fi', 'bash').map(([k]) => k), ['keyword', 'string', 'keyword', 'variable', 'keyword']);
});

test('JSON keys are properties and values are not', () => {
  assert.deepEqual(kinds('{"a": "b", "n": 1, "t": true}', 'json'), [
    ['property', '"a"'], ['string', '"b"'], ['property', '"n"'], ['number', '1'], ['property', '"t"'], ['constant', 'true'],
  ]);
});

test('a block still being written, with an open string or comment, does not fail', () => {
  assert.deepEqual(kinds('const s = "half', 'js'), [['keyword', 'const'], ['string', '"half']]);
  assert.deepEqual(kinds('/* open', 'js'), [['comment', '/* open']]);
});

test('diff lines are added, removed or meta', () => {
  assert.deepEqual(kinds('@@ -1 +1 @@\n-old\n+new\n same', 'diff'), [['meta', '@@ -1 +1 @@\n'], ['removed', '-old\n'], ['added', '+new\n']]);
});

test('very long code is left plain', () => {
  const long = 'const a = 1;\n'.repeat(3000);
  assert.deepEqual(tokens(long, 'js'), [{ type: null, text: long }]);
});
