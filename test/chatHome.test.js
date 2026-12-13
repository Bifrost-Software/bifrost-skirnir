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

test('auto opens an editor tab in Cursor and Grok Build, the view elsewhere', () => {
  assert.equal(usesEditorTab('auto', 'Cursor'), true);
  assert.equal(usesEditorTab('auto', 'Grok Build'), true);
  assert.equal(usesEditorTab('auto', 'Visual Studio Code'), false);
  assert.equal(usesEditorTab('auto', 'VSCodium'), false);
});

test('view and editor force the choice whatever the editor is called', () => {
  assert.equal(usesEditorTab('view', 'Cursor'), false);
  assert.equal(usesEditorTab('editor', 'Visual Studio Code'), true);
});
