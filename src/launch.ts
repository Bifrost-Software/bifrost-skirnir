// Starting our own T3 server and waiting until it is ready.
import { spawn, ChildProcess } from 'child_process';
import { childEnv, killTree } from './t3cli';

// Both `t3 serve` and `t3 pair` print this line. Require the newline so a half-received URL isn't used.
export const PAIRING_RE = /^Pairing URL:\s*(https?:\/\/\S+)\r?\n/m;
// A T3 background service prints no token, only its address and a hint to run `t3 pair`.
const SERVICE_RE = /^Connection string:\s*(https?:\/\/\S+)\r?\n[\s\S]*?Run `t3 pair`/m;
// cmd.exe and POSIX shells word a missing program differently.
const NOT_FOUND_RE = /is not recognized as an internal or external command|command not found|: not found/i;
const ALREADY_RUNNING_RE = /ServerAlreadyRunningError|server (?:already owns|is already running)/i;
// Strip ANSI colour/cursor codes before matching.
// eslint-disable-next-line no-control-regex -- the codes start with a control character
export const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;

export interface LaunchOptions {
  readonly command: string;
  readonly folder?: string;
  readonly timeoutMs: number;
}

/** What a launch tells, and asks of, the server that started it. */
export interface LaunchHost {
  readonly append: (text: string) => void;
  readonly log: (line: string) => void;
  readonly started: (proc: ChildProcess) => void;
  /** Lets go of the process. False when it was no longer the current one. */
  readonly release: (proc: ChildProcess) => boolean;
  readonly createPairingUrl: () => Promise<string>;
  /** Resolves once the open folder is a project, so it's there when the UI opens. */
  readonly ready: (status: 'running' | 'external', address: string, pairingUrl?: string) => Promise<void>;
  readonly failed: (message: string) => void;
  /** A server that was ready has exited. */
  readonly exited: () => void;
}

/** Runs the command and returns the server's address once it is ready. */
export function launchServer(options: LaunchOptions, host: LaunchHost): Promise<string> {
  return new Promise((resolve, reject) => new Launch(options, host, resolve, reject).run());
}

class Launch {
  private isSettled = false;
  /** A rolling buffer, so a line split across chunks is still found. */
  private tail = '';
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly options: LaunchOptions,
    private readonly host: LaunchHost,
    private readonly resolve: (address: string) => void,
    private readonly reject: (error: Error) => void
  ) {}

  run(): void {
    const { command, folder, timeoutMs } = this.options;
    const proc = spawn(command, {
      cwd: folder,
      shell: true,
      windowsHide: true,
      // On macOS/Linux, own process group so we can kill npx + node together.
      detached: process.platform !== 'win32',
      env: childEnv(),
    });
    this.host.started(proc);
    this.timer = setTimeout(() => this.handleTimeout(proc), timeoutMs);
    const handleData = (chunk: Buffer): void => this.handleData(chunk);
    proc.stdout?.on('data', handleData);
    proc.stderr?.on('data', handleData);
    proc.on('error', (err) => {
      this.host.log(`[skirnir] Failed to start: ${err.message}`);
      this.fail(`Couldn't run "${command}": ${err.message}`);
    });
    // 'close' rather than 'exit', so all output has arrived before we read it.
    proc.on('close', (code, signal) => this.handleClose(proc, code, signal));
  }

  private fail(message: string): void {
    if (this.isSettled) {
      return;
    }
    this.isSettled = true;
    clearTimeout(this.timer);
    this.host.failed(message);
    this.reject(new Error(message));
  }

  private succeed(status: 'running' | 'external', address: string, pairingUrl?: string): void {
    this.isSettled = true;
    clearTimeout(this.timer);
    void this.host.ready(status, address, pairingUrl).then(() => this.resolve(address));
  }

  private handleTimeout(proc: ChildProcess): void {
    if (this.host.release(proc)) {
      void killTree(proc);
    }
    this.fail(
      `T3 didn't finish starting within ${this.options.timeoutMs / 1000}s. ` +
        'Check "Skírnir: Show Server Output", or set skirnir.serverUrl to a server you started yourself.'
    );
  }

  private handleData(chunk: Buffer): void {
    const text = chunk.toString();
    this.host.append(text);
    if (this.isSettled) {
      return;
    }
    this.tail = (this.tail + text.replace(ANSI_RE, '')).slice(-8000);
    const pairing = this.tail.match(PAIRING_RE);
    if (pairing) {
      this.succeed('running', new URL(pairing[1]).origin, pairing[1]);
      return;
    }
    const service = this.tail.match(SERVICE_RE);
    if (service) {
      this.succeed('running', new URL(service[1]).origin);
    }
  }

  private handleClose(proc: ChildProcess, code: number | null, signal: NodeJS.Signals | null): void {
    this.host.log(`[skirnir] T3 exited (code ${code ?? '-'}, signal ${signal ?? '-'}).`);
    const isOurs = this.host.release(proc);
    if (this.isSettled) {
      if (isOurs) {
        this.host.exited();
      }
    } else if (isOurs && ALREADY_RUNNING_RE.test(this.tail)) {
      this.useRunningServer();
    } else if (NOT_FOUND_RE.test(this.tail)) {
      this.fail(
        `VS Code couldn't find the program in "${this.options.command}". Install the T3 Code desktop app or Node.js, ` +
          'make sure it is on the PATH VS Code sees, or put a full path in the skirnir.command setting.'
      );
    } else {
      this.fail(`T3 exited before it was ready (code ${code}). See "Skírnir: Show Server Output".`);
    }
  }

  /** Someone else's server holds T3's data folder: connect to it instead. */
  private useRunningServer(): void {
    clearTimeout(this.timer);
    this.host.log('[skirnir] A T3 server is already running; connecting to it.');
    this.host.createPairingUrl().then(
      (url) => this.succeed('external', new URL(url).origin, url),
      (err: Error) => this.fail(`A T3 server is already running, but pairing with it failed: ${err.message}`)
    );
  }
}
