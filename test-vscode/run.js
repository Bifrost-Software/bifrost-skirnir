// Runs the tests in test-vscode/suite inside a real VS Code, with a throwaway workspace of two folders
// and an empty T3 home, so the extension finds no server of yours and touches nothing.
// Needs `npm run compile` first. Set VSCODE_EXECUTABLE_PATH to use an installed VS Code
// instead of downloading one.
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { runTests } = require('@vscode/test-electron');

/** Two folders with a file each, opened together as one workspace. */
function makeWorkspace(root) {
  const folders = ['alpha', 'beta'].map((name) => {
    const folder = join(root, name);
    mkdirSync(folder);
    writeFileSync(join(folder, 'file.txt'), `${name}\n`);
    return folder;
  });
  const workspace = join(root, 'two.code-workspace');
  writeFileSync(workspace, JSON.stringify({ folders: folders.map((path) => ({ path })) }));
  return workspace;
}

async function main() {
  const root = mkdtempSync(join(tmpdir(), 'skirnir-vscode-'));
  try {
    await runTests({
      vscodeExecutablePath: process.env.VSCODE_EXECUTABLE_PATH || undefined,
      extensionDevelopmentPath: resolve(__dirname, '..'),
      extensionTestsPath: resolve(__dirname, 'suite', 'index.js'),
      launchArgs: [makeWorkspace(root), '--disable-extensions', '--disable-workspace-trust'],
      extensionTestsEnv: { T3CODE_HOME: join(root, 't3-home'), SKIRNIR_TEST_ROOT: root },
    });
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
