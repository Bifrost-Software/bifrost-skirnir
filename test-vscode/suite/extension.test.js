// The extension in a real VS Code: it starts, offers what package.json says, and follows the editor's folder.
const assert = require('node:assert/strict');
const { join } = require('node:path');
const vscode = require('vscode');

const manifest = require('../../package.json');
const ID = `${manifest.publisher}.${manifest.name}`;

/** Waits until `test` gives something, or fails after a few seconds. */
async function until(what, test, ms = 10_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const found = test();
    if (found) return found;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Gave up waiting for ${what}.`);
}

async function activated() {
  const extension = vscode.extensions.getExtension(ID);
  assert.ok(extension, `${ID} is not loaded`);
  return extension.isActive ? extension.exports : extension.activate();
}

const folderOf = (name) => vscode.workspace.workspaceFolders.find((f) => f.name === name).uri.fsPath;

async function openFileOf(name) {
  const file = vscode.Uri.file(join(folderOf(name), 'file.txt'));
  await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(file));
}

module.exports = [
  ['the extension starts', async () => {
    await activated();
    assert.equal(vscode.extensions.getExtension(ID).isActive, true);
  }],

  ['every command in package.json is registered', async () => {
    await activated();
    const registered = new Set(await vscode.commands.getCommands(true));
    const missing = manifest.contributes.commands.map((c) => c.command).filter((c) => !registered.has(c));
    assert.deepEqual(missing, []);
  }],

  ['the chat and the threads views open', async () => {
    await activated();
    await vscode.commands.executeCommand('skirnir.chat.focus');
    await vscode.commands.executeCommand('skirnir.threads.focus');
  }],

  ['the chat opens as an editor tab, once', async () => {
    await activated();
    const tabs = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => t.label === 'Skírnir');
    await vscode.commands.executeCommand('skirnir.openChatInEditor');
    await until('the chat tab', () => tabs().length === 1);
    await vscode.commands.executeCommand('skirnir.openChatInEditor');
    assert.equal(tabs().length, 1);
    await Promise.all(tabs().map((t) => vscode.window.tabGroups.close(t)));
  }],

  ['stopping a server that is not running says so and fails nothing', async () => {
    await activated();
    await vscode.commands.executeCommand('skirnir.stopServer');
    await vscode.commands.executeCommand('skirnir.showOutput');
  }],

  ['with two folders open, the folder of the file being edited is the one used', async () => {
    const { folder } = await activated();
    assert.equal(vscode.workspace.workspaceFolders.length, 2);
    await openFileOf('beta');
    await until('the second folder', () => folder() === folderOf('beta'));
    await openFileOf('alpha');
    await until('the first folder', () => folder() === folderOf('alpha'));
  }],

  ['something that is in no folder keeps the folder used last', async () => {
    const { folder } = await activated();
    await openFileOf('beta');
    await until('the second folder', () => folder() === folderOf('beta'));
    const note = await vscode.workspace.openTextDocument({ content: 'not in a folder' });
    await vscode.window.showTextDocument(note);
    await new Promise((resolve) => setTimeout(resolve, 300));
    assert.equal(folder(), folderOf('beta'));
  }],
];
