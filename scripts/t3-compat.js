// Checks that a T3 release still speaks the interface the chat tab uses, which T3 doesn't document.
// Starts a throwaway server with its own data folder, then connects the way the extension does.
// Needs no agent and no account. Run after `npm run compile`: node scripts/t3-compat.js [version]
const assert = require('node:assert/strict');
const { execFile, spawn } = require('node:child_process');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { createServer } = require('node:net');
const { tmpdir } = require('node:os');
const { dirname, join } = require('node:path');
const { promisify } = require('node:util');
const { randomUUID } = require('node:crypto');
const { exchangePairing, LiveConnection, SCOPES, ShellState } = require('../out/live');
const { environmentId, samePath } = require('../out/t3env');
const { INDEFINITELY } = require('../out/snooze');
const { withThreadMentions } = require('../out/mentions');
const { branchesFrom, strategyFor, worktreeChoice } = require('../out/where');

const run = promisify(execFile);
const START_MS = 5 * 60_000;
const ANSWER_MS = 60_000;
const version = process.argv[2] ?? 'latest';

if (!/^[A-Za-z0-9.-]+$/.test(version)) {
  throw new Error(`Not a version or tag: ${version}`);
}

/** The command line for `npx t3`, which on Windows only runs through a shell. */
function t3(args) {
  const all = ['-y', `t3@${version}`, ...args];
  return process.platform === 'win32'
    ? ['cmd.exe', ['/d', '/s', '/c', 'npx', ...all]]
    : ['npx', all];
}

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer().once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

/** Calls `attempt` until it returns something, or time runs out. */
async function until(what, ms, attempt) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const found = await attempt();
    if (found) {
      return found;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Gave up waiting for ${what}.`);
}

function stop(server) {
  if (server.exitCode !== null) {
    return Promise.resolve();
  }
  const ended = new Promise((resolve) => server.once('exit', resolve));
  if (process.platform === 'win32') {
    execFile('taskkill', ['/pid', String(server.pid), '/T', '/F'], () => undefined);
  } else {
    process.kill(-server.pid, 'SIGTERM');
  }
  return ended;
}

async function createCredential(env) {
  const grants = SCOPES.split(' ').flatMap((scope) => ['--scope', scope]);
  const [command, args] = t3(['auth', 'pairing', 'create', ...grants, '--ttl', '5m', '--json']);
  const { stdout } = await run(command, args, { env, timeout: START_MS });
  const { credential } = JSON.parse(stdout.slice(stdout.indexOf('{')));
  assert.equal(typeof credential, 'string', 'T3 printed no pairing credential');
  return credential;
}

/** Creates a thread, which needs no agent until a message is sent. */
async function createThread(connection, projectId, title) {
  const threadId = randomUUID();
  await connection.command({
    type: 'thread.create',
    threadId,
    projectId,
    createdBy: 'user',
    creationSource: 'web',
    title,
    modelSelection: { instanceId: 'codex', model: 'gpt-5.5' },
    runtimeMode: 'approval-required',
    interactionMode: 'default',
    branch: null,
    worktreePath: null,
  });
  return threadId;
}

/**
 * Steering a message into a run is understood: with no such run, T3 says so, where an unknown kind of
 * dispatch is refused without a reason. Needs no agent.
 */
async function checkSteer(connection, threadId) {
  const dispatch = (dispatchMode) =>
    connection.command({
      type: 'message.dispatch',
      createdBy: 'user',
      creationSource: 'web',
      threadId,
      messageId: randomUUID(),
      text: 'Compat check',
      attachments: [],
      dispatchMode,
    });
  await assert.rejects(dispatch({ type: 'steer_active', targetRunId: 'no-such-run' }), /not found/i, 'steer_active is not understood');
}

/** The queue's commands are understood: with no such queued run, T3 says so rather than refusing the command. */
async function checkQueue(connection, threadId) {
  for (const type of ['queued-run.cancel', 'queued-run.start']) {
    await assert.rejects(connection.command({ type, threadId, runId: 'no-such-run' }), (err) => !/invalid|unknown|decode/i.test(String(err.message)), `${type} is not understood`);
  }
  await assert.rejects(connection.command({ type: 'queued-run.edit', threadId, runId: 'no-such-run', text: 'x' }), (err) => !/invalid|unknown|decode/i.test(String(err.message)), 'queued-run.edit is not understood');
}

/**
 * Where a new thread can work: the folder's branches are listed, and a thread can start in the folder or in a
 * worktree of its own. Needs git and no agent.
 */
async function checkWorkspace(connection, shell, project, folder) {
  const listed = branchesFrom(await connection.call('vcs.listRefs', { cwd: folder }));
  assert.ok(listed?.names.includes('main'), 'vcs.listRefs does not list the branches');
  const launch = async (workspaceStrategy) => {
    const threadId = randomUUID();
    await connection.call('orchestration.launchThread', {
      commandId: randomUUID(),
      threadId,
      projectId: project.id,
      title: 'Compat where',
      generateTitle: false,
      modelSelection: { instanceId: 'codex', model: 'gpt-5.5' },
      runtimeMode: 'approval-required',
      interactionMode: 'default',
      workspaceStrategy,
      initialMessage: { messageId: randomUUID(), text: 'Compat check', attachments: [] },
    });
    return until('the thread', ANSWER_MS, () => shell.threads.get(threadId));
  };
  const inFolder = await launch(strategyFor(undefined, listed.names));
  assert.equal(inFolder.worktreePath ?? null, null, 'a thread in the folder has a worktree');
  const apart = await launch(strategyFor(worktreeChoice('main'), listed.names));
  // T3 makes the worktree after the thread appears.
  const path = await until('the worktree', ANSWER_MS, () => shell.threads.get(apart.id)?.worktreePath);
  assert.ok(!samePath(path, folder), 'a worktree thread works in the folder itself');
}

/**
 * A fork needs a finished turn, which a throwaway server without an agent has none of. A side chat does not, and
 * is listed as the source's child.
 */
async function checkFork(connection, shell, threadId) {
  const fork = (sideChat) =>
    connection.command({
      type: 'thread.fork',
      createdBy: 'user',
      creationSource: 'web',
      sourceThreadId: threadId,
      targetThreadId: randomUUID(),
      sourcePoint: { type: 'latest_stable' },
      sideChat,
      title: 'Compat fork',
    });
  await assert.rejects(fork(false), /stable source run/i, 'a fork without a finished turn is not refused with a reason');
  await fork(true);
  const child = await until('the side chat', ANSWER_MS, () => [...shell.threads.values()].find((t) => t.title === 'Compat fork'));
  assert.ok(child, 'a side chat is not listed');
}

/** A mentioned thread travels as a context record, and T3 keeps it with the message. */
async function checkMention(connection, project, environment) {
  // A thread of its own: the message starts a run, which the other checks must not meet.
  const threadId = await createThread(connection, project.id, 'Compat check');
  const messageId = randomUUID();
  const { text, records } = withThreadMentions('see @Compat check', [{ threadId }], new Map([[threadId, 'Compat check']]), environment);
  await connection.command({
    type: 'message.dispatch',
    createdBy: 'user',
    creationSource: 'web',
    threadId,
    messageId,
    text,
    context: { version: 1, records },
    attachments: [],
    dispatchMode: { type: 'queue_after_active' },
  });
  const kept = await until('the message with its mention', ANSWER_MS, async () => {
    let projection;
    const leave = connection.subscribe('orchestration.subscribeThread', { threadId }, (v) => v.kind === 'snapshot' && (projection = v.projection), () => undefined);
    await new Promise((resolve) => setTimeout(resolve, 1000));
    leave();
    return projection?.messages?.find((m) => m.id === messageId);
  });
  assert.equal(kept.context?.records?.[0]?.threadId, threadId, 'T3 dropped the thread mention');
  assert.match(kept.text, /t3-context:\/\/v1\/thread\//);
}

/** A folder can be added as a project over the connection, as the "Add a folder as a project" button does. */
async function checkAddProject(connection, shell, folder) {
  const added = mkdtempSync(join(dirname(folder), 'added-'));
  await connection.call('projects.mutate', { commandId: randomUUID(), type: 'project.create', projectId: randomUUID(), title: 'Compat added', workspaceRoot: added });
  await until('the added project', ANSWER_MS, () => [...shell.projects.values()].some((p) => samePath(p.workspaceRoot, added)));
}

/** Settling and snoozing, which the list's buttons do, and that T3 reports each. Indefinitely is a date at the end of time. */
async function checkSettling(connection, threadId, seen) {
  await connection.command({ type: 'thread.settle', threadId });
  await seen('the settle', (t) => t?.settledAt);
  await connection.command({ type: 'thread.unsettle', threadId, reason: 'user' });
  await seen('the reopen', (t) => t && !t.settledAt);
  await connection.command({ type: 'thread.snooze', threadId, snoozedUntil: INDEFINITELY });
  await seen('the snooze', (t) => t?.snoozedUntil);
  await connection.command({ type: 'thread.unsnooze', threadId, reason: 'user' });
  await seen('the wake', (t) => t && !t.snoozedUntil);
}

/**
 * What the thread list's buttons do: pin, unpin, rename and archive a thread, seen in the thread list.
 * A thread of another folder is listed with the others, and can be managed the same way.
 */
async function checkManagement(connection, shell, project, other, folder, base) {
  const threadId = await createThread(connection, project.id, 'Compat check');
  const seen = (what, test) => until(what, ANSWER_MS, () => test(shell.threads.get(threadId)));
  await seen('the new thread', (t) => t);
  await checkOtherFolder(connection, shell, project, other);
  await checkSteer(connection, threadId);
  await checkQueue(connection, threadId);
  await checkFork(connection, shell, threadId);
  await checkAddProject(connection, shell, folder);
  await checkMention(connection, project, await environmentId(base));
  await checkWorkspace(connection, shell, project, folder);
  await connection.command({ type: 'thread.pin', threadId });
  await seen('the pin', (t) => t?.pinnedAt);
  await connection.command({ type: 'thread.unpin', threadId });
  await seen('the unpin', (t) => t && !t.pinnedAt);
  await connection.command({ type: 'thread.metadata.update', threadId, title: 'Renamed' });
  await seen('the new title', (t) => t?.title === 'Renamed');
  await checkSettling(connection, threadId, seen);
  // Plan and Build, which the chat's mode switch changes.
  for (const mode of ['plan', 'default']) {
    await connection.command({ type: 'thread.interaction-mode.set', threadId, interactionMode: mode });
    await seen(`the ${mode} mode`, (t) => t?.interactionMode === mode);
  }
  await connection.command({ type: 'thread.archive', threadId });
  await seen('the archive', (t) => !t || t.archivedAt);
  assert.equal(shell.threadsOf(project.id).some((t) => t.id === threadId), false, 'an archived thread is still listed');
}

async function checkOtherFolder(connection, shell, project, other) {
  const awayId = await createThread(connection, other.id, 'Compat away');
  await until('the thread of the other folder', ANSWER_MS, () => shell.threads.get(awayId));
  const listed = shell.visibleThreads().map((t) => t.id);
  assert.ok(listed.includes(awayId), 'a thread of another folder is not listed');
  assert.equal(shell.threadsOf(project.id).some((t) => t.id === awayId), false, 'it is listed under this folder');
  await connection.command({ type: 'thread.pin', threadId: awayId });
  await until('the pin on the other folder', ANSWER_MS, () => shell.threads.get(awayId)?.pinnedAt);
  await connection.command({ type: 'thread.archive', threadId: awayId });
  await until('its archive', ANSWER_MS, () => !shell.threads.get(awayId) || shell.threads.get(awayId).archivedAt);
}

/** What the chat does when it connects: follow the thread list and read the agents. */
async function checkConnection(base, accessToken, folder, otherFolder) {
  const connection = await LiveConnection.open(base, accessToken, () => undefined);
  try {
    const shell = new ShellState();
    let failure;
    connection.subscribe('orchestration.subscribeShell', {}, (value) => shell.apply(value), (e) => (failure = e));
    await until('the project to appear in the thread list', ANSWER_MS, () => {
      if (failure) {
        throw failure;
      }
      return [folder, otherFolder].every((f) => [...shell.projects.values()].some((p) => samePath(p.workspaceRoot, f)));
    });
    const config = await connection.call('server.getConfig', {});
    assert.ok(Array.isArray(config?.providers), 'server.getConfig lists no providers');
    // What the message box completes after "/" and "$".
    for (const provider of config.providers) {
      assert.ok(Array.isArray(provider.slashCommands), `${provider.instanceId} lists no slashCommands`);
      assert.ok(Array.isArray(provider.skills), `${provider.instanceId} lists no skills`);
    }
    const projectOf = (root) => [...shell.projects.values()].find((p) => samePath(p.workspaceRoot, root));
    await checkManagement(connection, shell, projectOf(folder), projectOf(otherFolder), folder, base);
  } finally {
    connection.close();
  }
}

async function check(home, folder, otherFolder) {
  const env = { ...process.env, T3CODE_HOME: home, NO_COLOR: '1' };
  for (const added of [folder, otherFolder]) {
    const [addCommand, addArgs] = t3(['project', 'add', added]);
    await run(addCommand, addArgs, { env, timeout: START_MS });
  }
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const [command, args] = t3(['serve', '--host', '127.0.0.1', '--port', String(port)]);
  // Its output carries login tokens, so none of it is printed.
  const server = spawn(command, args, { env, cwd: folder, stdio: 'ignore', detached: process.platform !== 'win32' });
  try {
    await until('the server', START_MS, () => {
      assert.equal(server.exitCode, null, 'The T3 server stopped on its own');
      return environmentId(base).catch(() => undefined);
    });
    const token = await exchangePairing(base, await createCredential(env), 'Skírnir compatibility check');
    await checkConnection(base, token.accessToken, folder, otherFolder);
  } finally {
    await stop(server);
  }
}

/** A repository with one commit on main, which the worktree check starts from. */
async function makeRepository(folder) {
  const git = (...args) => run('git', ['-c', 'user.name=Compat', '-c', 'user.email=compat@example.invalid', ...args], { cwd: folder });
  await git('init', '-q', '-b', 'main');
  writeFileSync(join(folder, 'a.txt'), 'compat');
  await git('add', '.');
  await git('commit', '-q', '-m', 'Compat');
}

async function main() {
  const root = mkdtempSync(join(tmpdir(), 'skirnir-compat-'));
  try {
    const folder = mkdtempSync(join(root, 'project-'));
    await makeRepository(folder);
    await check(join(root, 'home'), folder, mkdtempSync(join(root, 'other-')));
    console.log(`t3@${version}: the chat's interface works.`);
  } finally {
    // The server may hold a file for a moment after it ends.
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  }
}

main().catch((error) => {
  console.error(`t3@${version}: ${error.message}`);
  process.exitCode = 1;
});
