// The manifest's trust promise: every setting that runs a command or picks the server is ignored when a
// folder is not trusted, and a new setting has to be put on one side or the other on purpose.
const test = require('node:test');
const assert = require('node:assert/strict');
const manifest = require('../package.json');

/** Settings that are safe to take from any folder: they run nothing and point nowhere. */
const HARMLESS = ['skirnir.keepServerRunning', 'skirnir.startupTimeoutSeconds', 'skirnir.chatPlacement'];

test('untrusted folders get limited support', () => {
  assert.equal(manifest.capabilities.untrustedWorkspaces.supported, 'limited');
});

test('every setting is either restricted or listed as harmless', () => {
  const restricted = manifest.capabilities.untrustedWorkspaces.restrictedConfigurations;
  const unclassified = Object.keys(manifest.contributes.configuration.properties).filter(
    (key) => !restricted.includes(key) && !HARMLESS.includes(key)
  );
  assert.deepEqual(unclassified, []);
});

test('the settings that run a command or choose the server are restricted', () => {
  const restricted = manifest.capabilities.untrustedWorkspaces.restrictedConfigurations;
  for (const key of ['skirnir.command', 'skirnir.pairCommand', 'skirnir.projectCommand', 'skirnir.serverUrl']) {
    assert.ok(restricted.includes(key), `${key} must be restricted`);
  }
});
