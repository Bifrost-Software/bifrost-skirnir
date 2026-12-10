import { parseJson, record, text as textOf, toError } from './guards';
import * as vscode from 'vscode';
import { spawn, exec, execFile, ChildProcess } from 'child_process';
import { existsSync, readFileSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';

export type ServerState = 'stopped' | 'starting' | 'running' | 'external' | 'error';

/** A one-time login link. T3 accepts it once, and only for a few minutes. */
interface Pairing {
  url: string;
  expiresAt: number;
}

// Both `t3 serve` and `t3 pair` print this line. Require the newline so a half-received URL isn't used.
const PAIRING_RE = /^Pairing URL:\s*(https?:\/\/\S+)\r?\n/m;
// A T3 background service prints no token, only its address and a hint to run `t3 pair`.
const SERVICE_RE = /^Connection string:\s*(https?:\/\/\S+)\r?\n[\s\S]*?Run `t3 pair`/m;
const PROJECT_EXISTS_RE = /ProjectAlreadyExistsError/;
// cmd.exe and POSIX shells word a missing program differently.
const NOT_FOUND_RE = /is not recognized as an internal or external command|command not found|: not found/i;
const ALREADY_RUNNING_RE = /ServerAlreadyRunningError|server (?:already owns|is already running)/i;
// Strip ANSI colour/cursor codes before matching.
// eslint-disable-next-line no-control-regex
const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
// A little under T3's 5 minutes.
const PAIRING_LIFETIME_MS = 4.5 * 60 * 1000;

/**
 * Starts and stops the T3 Code server for the current workspace,
 * or points at an already-running one.
 */
export class T3Server implements vscode.Disposable {
  private proc?: ChildProcess;
  private pending?: Promise<string>;
  private pairing?: Pairing;
  private _state: ServerState = 'stopped';
  private _url?: string;
  private _error?: string;
  /** Connected by attach(), so the open folder hasn't been added as a project yet. */
  private attached = false;

  private readonly _onDidChange = new vscode.EventEmitter<void>();
  readonly onDidChange = this._onDidChange.event;

  constructor(private readonly output: vscode.OutputChannel) {}

  get state(): ServerState {
    return this._state;
  }
  /** Address of the server, without any login token. */
  get url(): string | undefined {
    return this._url;
  }
  get lastError(): string | undefined {
    return this._error;
  }

  /** Returns the address of a running server, starting one if needed. */
  async start(): Promise<string> {
    const cfg = vscode.workspace.getConfiguration('skirnir');
    const configured = cfg.get<string>('serverUrl', '').trim();
    if (configured) {
      return this.useConfiguredUrl(configured);
    }
    if (this._state === 'running' && this._url) {
      return this._url;
    }
    if (this.pending) {
      return this.pending;
    }
    // A server we didn't start can disappear without us noticing.
    if (this._state === 'external' && this._url && (await isReachable(this._url))) {
      if (this.attached) {
        this.attached = false;
        await this.addWorkspaceProject();
      }
      return this._url;
    }
    this.pending ??= this.connectOrSpawn(cfg).finally(() => {
      this.pending = undefined;
    });
    return this.pending;
  }

  /** Connects to a server that is already running. Starts nothing and changes nothing in T3. */
  async attach(): Promise<void> {
    const idle = () => !this._url && !this.pending && this._state !== 'starting';
    if (!idle()) {
      return;
    }
    const configured = vscode.workspace.getConfiguration('skirnir').get<string>('serverUrl', '').trim();
    if (configured) {
      if ((await isReachable(configured)) && idle()) {
        this.useConfiguredUrl(configured);
      }
      return;
    }
    const running = await findRunningServer();
    if (running && idle()) {
      this.attached = true;
      this.setState('external', running);
    }
  }

  /** Forgets a server we didn't start once it stops answering. */
  async detachIfGone(): Promise<boolean> {
    const url = this._url;
    if (this._state !== 'external' || !url || (await isReachable(url))) {
      return false;
    }
    this.setState('stopped');
    return true;
  }

  /** Hands out the unused login link from startup, if there still is one. */
  takePairingUrl(): string | undefined {
    const pairing = this.pairing;
    this.pairing = undefined;
    return pairing && pairing.expiresAt > Date.now() ? pairing.url : undefined;
  }

  /** Asks the running server for a new one-time login link. */
  createPairingUrl(): Promise<string> {
    const command = t3Command(vscode.workspace.getConfiguration('skirnir'), 'pairCommand', 'pair');
    this.output.appendLine(`[skirnir] Pairing: ${command}`);
    return new Promise((resolve, reject) => {
      exec(command, { cwd: workspaceFolder(), env: childEnv(), windowsHide: true, timeout: 60_000 }, (err, stdout, stderr) => {
        const text = `${stdout}\n${stderr}`.replace(ANSI_RE, '');
        const match = text.match(PAIRING_RE);
        if (match) {
          resolve(match[1]);
          return;
        }
        this.output.appendLine(text);
        reject(new Error(`"${command}" didn't return a pairing link${err ? ` (${err.message.split('\n')[0]})` : ''}.`));
      });
    });
  }

  /** A one-time pairing code for a client with only these permissions. */
  createClientCredential(scopes: string[], label: string): Promise<string> {
    const pair = t3Command(vscode.workspace.getConfiguration('skirnir'), 'pairCommand', 'pair');
    const base = pair.replace(/\bpair\s*$/, 'auth pairing create');
    if (base === pair) {
      return Promise.reject(new Error('The skirnir.pairCommand setting has to end in "pair" for the chat to connect.'));
    }
    const grants = scopes.map((scope) => `--scope ${scope}`).join(' ');
    const command = `${base} ${grants} --ttl 5m --label ${quote(label)} --json`;
    this.output.appendLine(`[skirnir] Pairing: ${command}`);
    return new Promise((resolve, reject) => {
      exec(command, { cwd: workspaceFolder(), env: childEnv(), windowsHide: true, timeout: 60_000 }, (err, stdout) => {
        // The output holds the code, so it is never logged.
        try {
          const credential = textOf(record(parseJson(stdout.slice(stdout.indexOf('{')))).credential);
          if (credential) {
            resolve(credential);
            return;
          }
        } catch {
          // Reported below.
        }
        reject(new Error(`"${command}" didn't return a pairing code${err ? ` (exit code ${err.code})` : ''}.`));
      });
    });
  }

  /** Registers the open folder as a T3 project. A failure is logged and doesn't stop T3 from opening. */
  addWorkspaceProject(): Promise<void> {
    const cfg = vscode.workspace.getConfiguration('skirnir');
    const folder = workspaceFolder();
    // With skirnir.serverUrl the server may be on another machine, where projectCommand can't reach it.
    const configured = cfg.get<string>('serverUrl', '').trim();
    if (!folder || configured || !cfg.get<boolean>('addWorkspaceProject', true)) {
      return Promise.resolve();
    }
    const command = `${t3Command(cfg, 'projectCommand', 'project add')} ${quote(folder)}`;
    this.output.appendLine(`[skirnir] Adding project: ${command}`);
    return new Promise((resolve) => {
      exec(command, { cwd: folder, env: childEnv(), windowsHide: true, timeout: 60_000 }, (err, stdout, stderr) => {
        const text = `${stdout}\n${stderr}`.replace(ANSI_RE, '').trim();
        if (!err) {
          this.output.appendLine(`[skirnir] ${text}`);
        } else if (PROJECT_EXISTS_RE.test(text)) {
          this.output.appendLine('[skirnir] The folder is already a T3 project.');
        } else {
          this.output.appendLine(`[skirnir] Couldn't add the project:\n${text || err.message}`);
          void vscode.window.showWarningMessage('This folder wasn\'t added as a T3 project. See "Skírnir: Show Server Output".');
        }
        resolve();
      });
    });
  }

  async stop(): Promise<void> {
    const proc = this.proc;
    this.proc = undefined;
    this.pairing = undefined;
    if (!proc || proc.pid === undefined) {
      this.setState('stopped');
      return;
    }
    this.output.appendLine('[skirnir] Stopping T3 server…');
    await killTree(proc);
    this.setState('stopped');
  }

  async restart(): Promise<string> {
    await this.stop();
    return this.start();
  }

  dispose(): void {
    const keep = vscode.workspace.getConfiguration('skirnir').get<boolean>('keepServerRunning', false);
    if (!keep) {
      void this.stop();
    }
    this._onDidChange.dispose();
  }

  /** Uses the server that is already running (the desktop app's, for one); starts our own only if there is none. */
  private async connectOrSpawn(cfg: vscode.WorkspaceConfiguration): Promise<string> {
    const running = await findRunningServer();
    if (!running) {
      return this.spawnServer(cfg);
    }
    this.pairing = undefined;
    this.setState('starting');
    this.output.appendLine(`[skirnir] A T3 server is already running at ${running}; using it.`);
    try {
      const link = await this.createPairingUrl();
      const address = new URL(link).origin;
      this.pairing = { url: link, expiresAt: Date.now() + PAIRING_LIFETIME_MS };
      this.setState('external', address);
      await this.addWorkspaceProject();
      return address;
    } catch (err) {
      const message = `A T3 server is already running, but pairing with it failed: ${toError(err).message}`;
      this.setState('error', undefined, message);
      throw new Error(message, { cause: err });
    }
  }

  private useConfiguredUrl(configured: string): string {
    const url = new URL(configured);
    // A pasted pairing link logs in once; after that only its address is useful.
    if (url.hash.startsWith('#token=')) {
      const address = url.origin;
      if (this._url !== address) {
        this.pairing = { url: configured, expiresAt: Date.now() + PAIRING_LIFETIME_MS };
        this.setState('external', address);
      }
      return address;
    }
    if (this._url !== configured) {
      this.setState('external', configured);
    }
    return configured;
  }

  private spawnServer(cfg: vscode.WorkspaceConfiguration): Promise<string> {
    const base = t3Command(cfg, 'command', 'serve');
    const folder = workspaceFolder();
    const command =
      cfg.get<boolean>('passWorkspaceFolder', false) && folder ? `${base} ${quote(folder)}` : base;
    const timeoutMs = Math.max(10, cfg.get<number>('startupTimeoutSeconds', 120)) * 1000;

    this.pairing = undefined;
    this.setState('starting');
    this.output.appendLine(`[skirnir] Starting: ${command}`);
    this.output.appendLine(`[skirnir] Working folder: ${folder ?? '(none, using extension host cwd)'}`);

    return new Promise<string>((resolve, reject) => {
      const proc = spawn(command, {
        cwd: folder,
        shell: true,
        windowsHide: true,
        // On macOS/Linux, own process group so we can kill npx + node together.
        detached: process.platform !== 'win32',
        env: childEnv(),
      });
      this.proc = proc;

      let settled = false;
      let tail = '';

      const fail = (message: string) => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        this.setState('error', undefined, message);
        reject(new Error(message));
      };

      const ready = (state: 'running' | 'external', address: string, pairingUrl?: string) => {
        settled = true;
        clearTimeout(timer);
        if (pairingUrl) {
          this.pairing = { url: pairingUrl, expiresAt: Date.now() + PAIRING_LIFETIME_MS };
        }
        this.output.appendLine(`\n[skirnir] T3 is ready at ${address}.`);
        this.setState(state, address);
        // Add the project before resolving, so it's there when the UI opens.
        void this.addWorkspaceProject().then(() => resolve(address));
      };

      const timer = setTimeout(() => {
        if (this.proc === proc) {
          this.proc = undefined;
          void killTree(proc);
        }
        fail(
          `T3 didn't finish starting within ${timeoutMs / 1000}s. ` +
            'Check "Skírnir: Show Server Output", or set skirnir.serverUrl to a server you started yourself.'
        );
      }, timeoutMs);

      const onData = (chunk: Buffer) => {
        const text = chunk.toString();
        this.output.append(text);
        if (settled) {
          return;
        }
        // Keep a rolling buffer so a line split across chunks is still found.
        tail = (tail + text.replace(ANSI_RE, '')).slice(-8000);
        const pairing = tail.match(PAIRING_RE);
        if (pairing) {
          ready('running', new URL(pairing[1]).origin, pairing[1]);
          return;
        }
        const service = tail.match(SERVICE_RE);
        if (service) {
          ready('running', new URL(service[1]).origin);
        }
      };

      proc.stdout?.on('data', onData);
      proc.stderr?.on('data', onData);

      proc.on('error', (err) => {
        this.output.appendLine(`[skirnir] Failed to start: ${err.message}`);
        fail(`Couldn't run "${command}": ${err.message}`);
      });

      // 'close' rather than 'exit', so all output has arrived before we read it.
      proc.on('close', (code, signal) => {
        this.output.appendLine(`[skirnir] T3 exited (code ${code ?? '-'}, signal ${signal ?? '-'}).`);
        const ours = this.proc === proc;
        if (ours) {
          this.proc = undefined;
        }
        if (settled) {
          if (ours && this._state === 'running') {
            this.setState('stopped');
          }
          return;
        }
        if (ours && ALREADY_RUNNING_RE.test(tail)) {
          // Someone else's server holds T3's data folder: connect to it instead.
          clearTimeout(timer);
          this.output.appendLine('[skirnir] A T3 server is already running; connecting to it.');
          this.createPairingUrl().then(
            (url) => ready('external', new URL(url).origin, url),
            (err: Error) => fail(`A T3 server is already running, but pairing with it failed: ${err.message}`)
          );
          return;
        }
        if (NOT_FOUND_RE.test(tail)) {
          fail(
            `VS Code couldn't find the program in "${command}". Install the T3 Code desktop app or Node.js, ` +
              'make sure it is on the PATH VS Code sees, or put a full path in the skirnir.command setting.'
          );
          return;
        }
        fail(`T3 exited before it was ready (code ${code}). See "Skírnir: Show Server Output".`);
      });
    });
  }

  private setState(state: ServerState, url?: string, error?: string) {
    this._state = state;
    this._url = state === 'running' || state === 'external' ? url : undefined;
    this._error = error;
    this._onDidChange.fire();
  }
}

/**
 * The command from a setting. Left at its default, an installed `t3` is preferred: it needs no
 * Node.js on PATH and matches the installed app.
 */
function t3Command(cfg: vscode.WorkspaceConfiguration, setting: string, subcommand: string): string {
  const fallback = `npx -y t3@latest ${subcommand}`;
  const configured = cfg.get<string>(setting, fallback).trim();
  if (configured !== fallback) {
    return configured;
  }
  const installed = installedT3();
  return installed ? `${quote(installed)} ${subcommand}` : configured;
}

function installedT3(): string | undefined {
  const home = homedir();
  if (process.platform === 'win32') {
    const t3 = join(home, '.t3', 'bin', 't3.cmd');
    return existsSync(t3) ? t3 : undefined;
  }
  // The macOS and Linux installer puts the command in ~/.local/bin and the program under ~/.t3/runtime.
  // Without the latter, a `t3` there is some other program.
  const places = [join(home, '.t3', 'bin', 't3')];
  if (existsSync(join(home, '.t3', 'runtime'))) {
    places.push(join(home, '.local', 'bin', 't3'));
  }
  return places.find((t3) => existsSync(t3));
}

function workspaceFolder(): string | undefined {
  return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
}

/** Quotes a path for the shell. In POSIX double quotes, "$(…)" in a folder name would run. */
function quote(path: string): string {
  return process.platform === 'win32' ? `"${path}"` : `'${path.replace(/'/g, `'\\''`)}'`;
}

function childEnv(): NodeJS.ProcessEnv {
  return { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' };
}

/**
 * T3 records its running server in its data folder. The file can outlive a server that was
 * killed, so also ask the address whether a T3 server answers.
 */
async function findRunningServer(): Promise<string | undefined> {
  const home = process.env.T3CODE_HOME?.trim() || join(homedir(), '.t3');
  try {
    const runtime = readFileSync(join(home, 'userdata', 'server-runtime.json'), 'utf8');
    const origin = textOf(record(parseJson(runtime)).origin);
    if (!origin) {
      return undefined;
    }
    const response = await fetch(new URL('/.well-known/t3/environment', origin), { signal: AbortSignal.timeout(3000) });
    return response.ok ? origin : undefined;
  } catch {
    return undefined;
  }
}

async function isReachable(url: string): Promise<boolean> {
  try {
    await fetch(url, { signal: AbortSignal.timeout(3000) });
    return true;
  } catch {
    return false;
  }
}

function killTree(proc: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    const { pid } = proc;
    if (pid === undefined) {
      // It never started.
      resolve();
      return;
    }
    const done = () => resolve();
    proc.once('exit', done);
    setTimeout(done, 5000);
    try {
      if (process.platform === 'win32') {
        // shell:true on Windows means cmd.exe -> npx -> node -> t3.exe; /T kills the whole tree.
        execFile('taskkill', ['/pid', String(pid), '/T', '/F'], () => undefined);
      } else {
        process.kill(-pid, 'SIGTERM');
      }
    } catch {
      try {
        proc.kill();
      } catch {
        /* already gone */
      }
    }
  });
}
