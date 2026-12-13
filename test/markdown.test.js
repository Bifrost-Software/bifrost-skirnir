// How the chat page draws what an agent writes.
const { test } = require('node:test');
const assert = require('node:assert/strict');

global.window = {};
global.document = require('./fakeDom');
require('../media/markdown');

/** The drawing, without the outer box. */
const draw = (markdown) => global.window.skirnirMarkdown(markdown).outline.slice('<div class="md">'.length, -'</div>'.length);

test('paragraphs keep their line breaks and are split by blank lines', () => {
  assert.equal(draw('one\ntwo\n\nthree'), '<div class="text">one\ntwo</div><div class="text">three</div>');
});

test('headings, rules and quotes', () => {
  assert.equal(draw('# A\n#### B\n---\n> said'), '<h3>A</h3><h6>B</h6><hr></hr><blockquote><div class="text">said</div></blockquote>');
});

test('bold, italic and code, but not multiplication', () => {
  assert.equal(draw('**b** *i* `*c*` 2*3*4'), '<div class="text"><strong>b</strong> <em>i</em> <code>*c*</code> 2*3*4</div>');
});

test('a web link shows its address and is not a link to click', () => {
  assert.equal(
    draw('[docs](https://example.test/a)'),
    '<div class="text"><span class="link">docs<span class="address"> (https://example.test/a)</span></span></div>'
  );
  assert.equal(draw('[live.ts](src/live.ts)'), '<div class="text"><span class="link">live.ts</span></div>');
});

test('HTML in an answer stays text', () => {
  const root = global.window.skirnirMarkdown('<img src=x onerror=alert(1)>');
  assert.deepEqual(root.children[0].children, ['<img src=x onerror=alert(1)>']);
});

test('nested and numbered lists', () => {
  assert.equal(draw('3. a\n4. b\n   - c\n   - d\n5. e'), '<ol start="3"><li>a</li><li>b<ul><li>c</li><li>d</li></ul></li><li>e</li></ol>');
});

test('a table, with a pipe inside a cell', () => {
  assert.equal(
    draw('| a | b |\n|---|---|\n| 1 | x \\| y |'),
    '<div class="table"><table><tr><th>a</th><th>b</th></tr><tr><td>1</td><td>x | y</td></tr></table></div>'
  );
});

test('a code block is left as it is, also while it is still being written', () => {
  assert.equal(draw('```js\n# not a heading\n```\nafter'), '<pre># not a heading</pre><div class="text">after</div>');
  assert.equal(draw('```\nhalf'), '<pre>half</pre>');
});

test('a code block with a known language is coloured, and one without is not', () => {
  global.window.skirnirHighlight = require('../media/highlight') && global.window.skirnirHighlight;
  assert.equal(draw('```js\nconst a = 1\n```'), '<pre><span class="tok-keyword">const</span> a = <span class="tok-number">1</span></pre>');
  assert.equal(draw('```\nconst a = 1\n```'), '<pre>const a = 1</pre>');
});
