// Stopping a server the way Skírnir does, on whichever system this runs: the command runs through a shell,
// and ending it must end what it started too. CI runs this on Windows, macOS and Linux.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { childEnv, killPid, killTree } = require('../../out/t3cli');

/** A program that starts a child of its own, tells its number, and then waits. */
const PARENT = `
const child = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
console.log('child ' + child.pid);
setInterval(() => {}, 1000);
`;

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function until(what, test, ms = 10_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await test()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Gave up waiting for ${what}.`);
}

/** Starts the program as launch.ts starts the server: through a shell, in its own group where there are groups. */
function start(folder) {
  const script = join(folder, 'parent.js');
  writeFileSync(script, PARENT);
  const proc = spawn(`"${process.execPath}" "${script}"`, {
    shell: true,
    windowsHide: true,
    detached: process.platform !== 'win32',
    env: { ...childEnv(), ELECTRON_RUN_AS_NODE: '1' },
  });
  let output = '';
  proc.stdout.on('data', (chunk) => (output += chunk));
  const childPid = async () => {
    await until('the program to start its child', () => /child \d+/.test(output));
    return Number(/child (\d+)/.exec(output)[1]);
  };
  return { proc, childPid };
}

module.exports = [
  ['ending a server started through a shell ends what it started too', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'skirnir-proc-'));
    try {
      const { proc, childPid } = start(folder);
      const child = await childPid();
      assert.equal(isAlive(child), true);
      await killTree(proc);
      await until('the child to end', () => !isAlive(child));
    } finally {
      rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    }
  }],

  ['a server remembered by its number is ended by it', async () => {
    const proc = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      detached: process.platform !== 'win32',
      env: { ...childEnv(), ELECTRON_RUN_AS_NODE: '1' },
    });
    await until('it to start', () => proc.pid !== undefined);
    assert.equal(isAlive(proc.pid), true);
    killPid(proc.pid);
    await until('it to end', () => !isAlive(proc.pid));
  }],
];
