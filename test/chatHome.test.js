// Which home the chat gets depends only on whether the editor kept the side bar view.
const test = require('node:test');
const assert = require('node:assert/strict');

// chatHome.ts imports vscode, which only exists inside the editor: stand in for it.
require('node:module')._load = ((load) => (request, ...rest) =>
  request === 'vscode' ? {} : load(request, ...rest))(require('node:module')._load);
const { homeFor, focusCommand, usesEditorTab } = require('../out/chatHome');

test('the side bar when the editor registered its view', () => {
  assert.equal(homeFor(['a', 'skirnir.chat.focus']), 'sideBar');
});

test('the bottom panel when the editor dropped the side bar view', () => {
  assert.equal(homeFor(['a', 'skirnir.chatPanel.focus']), 'panel');
  assert.equal(homeFor([]), 'panel');
});

test('each home brings its own view forward', () => {
  assert.equal(focusCommand('sideBar'), 'skirnir.chat.focus');
  assert.equal(focusCommand('panel'), 'skirnir.chatPanel.focus');
});

test('auto and view open the chat view, only editor opens an editor tab', () => {
  assert.equal(usesEditorTab('auto'), false);
  assert.equal(usesEditorTab('view'), false);
  assert.equal(usesEditorTab('editor'), true);
});
