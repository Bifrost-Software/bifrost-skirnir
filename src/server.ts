import * as vscode from 'vscode';
import { exec, ChildProcess } from 'child_process';
import { parseJson, record, text as textOf, toError } from './guards';
import { ANSI_RE, launchServer, LaunchHost, PAIRING_RE } from './launch';
import { isRemembered, readRuntime } from './runtime';
import { childEnv, killPid, killTree, quote, t3Command, workspaceFolder } from './t3cli';

/** Where we note which server we started, so a later window can tell it is ours. */
const STARTED_KEY = 'startedServer';

export type ServerState = 'stopped' | 'starting' | 'running' | 'external' | 'error';

/** A one-time login link. T3 accepts it once, and only for a few minutes. */
interface Pairing {
  readonly url: string;
  readonly expiresAt: number;
}

type Current =
  | { readonly status: 'stopped' | 'starting' }
  | { readonly status: 'running' | 'external'; readonly url: string }
  | { readonly status: 'error'; readonly message: string };

const PROJECT_EXISTS_RE = /ProjectAlreadyExistsError/;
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
  private current: Current = { status: 'stopped' };
  /** Connected by attach(), so the open folder hasn't been added as a project yet. */
  private isAttached = false;

  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;

  constructor(
    private readonly output: vscode.OutputChannel,
    private readonly memory: vscode.Memento
  ) {}

  get state(): ServerState {
    return this.current.status;
  }
  /** Address of the server, without any login token. */
  get url(): string | undefined {
    return 'url' in this.current ? this.current.url : undefined;
  }
  get lastError(): string | undefined {
    return this.current.status === 'error' ? this.current.message : undefined;
  }

  /** Returns the address of a running server, starting one if needed. */
  async start(): Promise<string> {
    const cfg = vscode.workspace.getConfiguration('skirnir');
    const configured = cfg.get<string>('serverUrl', '').trim();
    if (configured) {
      return this.useConfiguredUrl(configured);
    }
    if (this.current.status === 'running') {
      return this.current.url;
    }
    if (this.pending) {
      return this.pending;
    }
    // A server we didn't start can disappear without us noticing.
    if (this.current.status === 'external') {
      const { url } = this.current;
      if (await isReachable(url)) {
        await this.addProjectIfAttached();
        return url;
      }
    }
    this.pending ??= this.connectOrSpawn(cfg).finally(() => {
      this.pending = undefined;
    });
    return this.pending;
  }

  private async addProjectIfAttached(): Promise<void> {
    if (this.isAttached) {
      this.isAttached = false;
      await this.addWorkspaceProject();
    }
  }

  /** Connects to a server that is already running. Starts nothing and changes nothing in T3. */
  async attach(): Promise<void> {
    const isIdle = (): boolean => !this.url && !this.pending && this.state !== 'starting';
    if (!isIdle()) {
      return;
    }
    const configured = vscode.workspace.getConfiguration('skirnir').get<string>('serverUrl', '').trim();
    if (configured) {
      if ((await isReachable(configured)) && isIdle()) {
        this.useConfiguredUrl(configured);
      }
      return;
    }
    const running = await findRunningServer();
    if (running && isIdle()) {
      this.isAttached = true;
      this.setState({ status: 'external', url: running });
    }
  }

  /** Forgets a server we didn't start once it stops answering. */
  async detachIfGone(): Promise<boolean> {
    if (this.current.status !== 'external' || (await isReachable(this.current.url))) {
      return false;
    }
    this.setState({ status: 'stopped' });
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
  createClientCredential(scopes: readonly string[], label: string): Promise<string> {
    const pair = t3Command(vscode.workspace.getConfiguration('skirnir'), 'pairCommand', 'pair');
    const base = pair.replace(/\bpair\s*$/, 'auth pairing create');
    if (base === pair) {
      return Promise.reject(new Error('The skirnir.pairCommand setting has to end in "pair" for the chat to connect.'));
    }
    const grants = scopes.map((scope) => `--scope ${scope}`).join(' ');
    return this.runForCredential(`${base} ${grants} --ttl 5m --label ${quote(label)} --json`);
  }

  private runForCredential(command: string): Promise<string> {
    this.output.appendLine(`[skirnir] Pairing: ${command}`);
    return new Promise((resolve, reject) => {
      exec(command, { cwd: workspaceFolder(), env: childEnv(), windowsHide: true, timeout: 60_000 }, (err, stdout) => {
        // The output holds the code, so it is never logged.
        const credential = credentialFrom(stdout);
        if (credential) {
          resolve(credential);
        } else {
          reject(new Error(`"${command}" didn't return a pairing code${err ? ` (exit code ${err.code})` : ''}.`));
        }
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
        this.reportProject(err, `${stdout}\n${stderr}`.replace(ANSI_RE, '').trim());
        resolve();
      });
    });
  }

  private reportProject(err: Error | null, text: string): void {
    if (!err) {
      this.output.appendLine(`[skirnir] ${text}`);
    } else if (PROJECT_EXISTS_RE.test(text)) {
      this.output.appendLine('[skirnir] The folder is already a T3 project.');
    } else {
      this.output.appendLine(`[skirnir] Couldn't add the project:\n${text || err.message}`);
      void vscode.window.showWarningMessage('This folder wasn\'t added as a T3 project. See "Skírnir: Show Server Output".');
    }
  }

  /**
   * Stops a server this extension started in an earlier window and left running, and only that one:
   * T3 names the server's process, and it is ended only if we noted starting that very one.
   */
  async stopRemembered(): Promise<boolean> {
    const running = readRuntime();
    if (!running || !isRemembered(running, this.memory.get(STARTED_KEY))) {
      return false;
    }
    this.output.appendLine('[skirnir] Stopping the T3 server this extension started earlier…');
    killPid(running.pid);
    await this.memory.update(STARTED_KEY, undefined);
    this.setState({ status: 'stopped' });
    return true;
  }

  private rememberStarted(): void {
    const running = readRuntime();
    void this.memory.update(STARTED_KEY, running && { pid: running.pid, startedAt: running.startedAt });
  }

  async stop(): Promise<void> {
    const proc = this.proc;
    this.proc = undefined;
    this.pairing = undefined;
    void this.memory.update(STARTED_KEY, undefined);
    if (!proc || proc.pid === undefined) {
      this.setState({ status: 'stopped' });
      return;
    }
    this.output.appendLine('[skirnir] Stopping T3 server…');
    await killTree(proc);
    this.setState({ status: 'stopped' });
  }

  async restart(): Promise<string> {
    await this.stop();
    return this.start();
  }

  dispose(): void {
    const shouldKeep = vscode.workspace.getConfiguration('skirnir').get<boolean>('keepServerRunning', false);
    if (!shouldKeep) {
      void this.stop();
    }
    this.changed.dispose();
  }

  /** Uses the server that is already running (the desktop app's, for one); starts our own only if there is none. */
  private async connectOrSpawn(cfg: vscode.WorkspaceConfiguration): Promise<string> {
    const running = await findRunningServer();
    if (!running) {
      return this.spawnServer(cfg);
    }
    this.pairing = undefined;
    this.setState({ status: 'starting' });
    this.output.appendLine(`[skirnir] A T3 server is already running at ${running}; using it.`);
    try {
      const link = await this.createPairingUrl();
      const address = new URL(link).origin;
      this.rememberPairing(link);
      this.setState({ status: 'external', url: address });
      await this.addWorkspaceProject();
      return address;
    } catch (err) {
      const message = `A T3 server is already running, but pairing with it failed: ${toError(err).message}`;
      this.setState({ status: 'error', message });
      throw new Error(message, { cause: err });
    }
  }

  private useConfiguredUrl(configured: string): string {
    const url = new URL(configured);
    // A pasted pairing link logs in once; after that only its address is useful.
    if (url.hash.startsWith('#token=')) {
      const address = url.origin;
      if (this.url !== address) {
        this.rememberPairing(configured);
        this.setState({ status: 'external', url: address });
      }
      return address;
    }
    if (this.url !== configured) {
      this.setState({ status: 'external', url: configured });
    }
    return configured;
  }

  private rememberPairing(url: string): void {
    this.pairing = { url, expiresAt: Date.now() + PAIRING_LIFETIME_MS };
  }

  private spawnServer(cfg: vscode.WorkspaceConfiguration): Promise<string> {
    const base = t3Command(cfg, 'command', 'serve');
    const folder = workspaceFolder();
    const command =
      cfg.get<boolean>('passWorkspaceFolder', false) && folder ? `${base} ${quote(folder)}` : base;
    const timeoutMs = Math.max(10, cfg.get<number>('startupTimeoutSeconds', 120)) * 1000;

    this.pairing = undefined;
    this.setState({ status: 'starting' });
    this.output.appendLine(`[skirnir] Starting: ${command}`);
    this.output.appendLine(`[skirnir] Working folder: ${folder ?? '(none, using extension host cwd)'}`);
    return launchServer({ command, folder, timeoutMs }, this.launchHost());
  }

  private launchHost(): LaunchHost {
    return {
      append: (text) => this.output.append(text),
      log: (line) => this.output.appendLine(line),
      started: (proc) => {
        this.proc = proc;
      },
      release: (proc) => {
        const isOurs = this.proc === proc;
        if (isOurs) {
          this.proc = undefined;
        }
        return isOurs;
      },
      createPairingUrl: () => this.createPairingUrl(),
      ready: (status, address, pairingUrl) => {
        if (pairingUrl) {
          this.rememberPairing(pairingUrl);
        }
        this.output.appendLine(`\n[skirnir] T3 is ready at ${address}.`);
        // Only a server we hold the process of: a background service was started by someone else.
        if (status === 'running' && this.proc) {
          this.rememberStarted();
        }
        this.setState({ status, url: address });
        return this.addWorkspaceProject();
      },
      failed: (message) => this.setState({ status: 'error', message }),
      exited: () => {
        if (this.state === 'running') {
          this.setState({ status: 'stopped' });
        }
      },
    };
  }

  private setState(next: Current): void {
    this.current = next;
    this.changed.fire();
  }
}

/** The pairing code in the output of `t3 auth pairing create --json`. */
function credentialFrom(stdout: string): string | undefined {
  try {
    return textOf(record(parseJson(stdout.slice(stdout.indexOf('{')))).credential);
  } catch {
    return undefined;
  }
}

/**
 * T3 records its running server in its data folder. The file can outlive a server that was
 * killed, so also ask the address whether a T3 server answers.
 */
async function findRunningServer(): Promise<string | undefined> {
  const origin = readRuntime()?.origin;
  if (!origin) {
    return undefined;
  }
  try {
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
