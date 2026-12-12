// Which folder of a workspace Skírnir works in.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chooseFolder } = require('../out/folderChoice');

const folders = ['/work/api', '/work/web'];

test('the folder of the file being edited is the one used', () => {
  assert.equal(chooseFolder(folders, '/work/web', '/work/api'), '/work/web');
});

test('looking at something that is in no folder keeps the folder used last', () => {
  assert.equal(chooseFolder(folders, undefined, '/work/web'), '/work/web');
  assert.equal(chooseFolder(folders, '/elsewhere', '/work/web'), '/work/web');
});

test('with nothing to go on, or a folder that was closed, the first folder is used', () => {
  assert.equal(chooseFolder(folders), '/work/api');
  assert.equal(chooseFolder(folders, undefined, '/gone'), '/work/api');
});

test('without folders there is none', () => {
  assert.equal(chooseFolder([], '/work/web', '/work/api'), undefined);
});
