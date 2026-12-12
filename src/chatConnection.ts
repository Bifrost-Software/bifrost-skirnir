// Keeps the chat connected to T3: signing in, connecting, and trying again.
import * as vscode from 'vscode';
import { ChatSession } from './chatSession';
import { toError } from './guards';
import { exchangePairing, LiveConnection, modelsFrom, SCOPES, ShellState, toolsFrom } from './live';
import { parseToken, SignInRequired, Token } from './mcp';
import { T3Server } from './server';
import { serverKey } from './t3env';

const CLIENT_LABEL = 'Skírnir chat for VS Code';
const RETRY_MS = 3000;
/** Nobody is watching the tab, so there is less hurry. */
const HIDDEN_RETRY_MS = 30_000;
/** Set once the chat has connected, so that it is worth connecting before the tab is opened. */
const CONNECTED = 'chatConnected';

export interface ViewState {
  readonly isShowing: () => boolean;
  /** The thread list changed, or went away. */
  readonly handleThreadsChange: () => void;
}

export class ChatConnection implements vscode.Disposable {
  private retry?: NodeJS.Timeout;
  private isOpening = false;
  private isDisposed = false;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly server: T3Server,
    private readonly output: vscode.OutputChannel,
    private readonly session: ChatSession,
    private readonly view: ViewState
  ) {}

  dispose(): void {
    this.isDisposed = true;
    this.disconnect();
  }

  /** Connects if a sign-in is stored; otherwise says what is missing. */
  async open(): Promise<void> {
    // With the tab hidden, only a chat that has been used here before is worth watching.
    const isWanted =
      this.view.isShowing() ||
      Boolean(vscode.workspace.workspaceFolders?.length && this.context.globalState.get(CONNECTED));
    if (this.isDisposed || !isWanted || this.isOpening) {
      return;
    }
    clearTimeout(this.retry);
    this.isOpening = true;
    try {
      await this.connect();
    } catch (err) {
      await this.handleOpenFailure(err);
    } finally {
      this.isOpening = false;
    }
  }

  disconnect(): void {
    clearTimeout(this.retry);
    this.session.release()?.close();
    this.view.handleThreadsChange();
  }

  /** Pairs with T3, asking for no more than the chat needs. Only ever runs from a click. */
  async signIn(): Promise<void> {
    const base = new URL(await this.server.start()).origin;
    const credential = await this.pairingCredential();
    if (credential === undefined) {
      return;
    }
    const token = await exchangePairing(base, credential, CLIENT_LABEL);
    await this.context.secrets.store(await this.secretName(base), JSON.stringify(token));
    this.output.appendLine(`[skirnir] Chat connected to ${base} with: ${SCOPES}.`);
    this.disconnect();
    await this.open();
  }

  /** Removes the stored sign-in. The access itself is revoked in T3's settings. */
  async forget(): Promise<void> {
    await this.deleteToken();
    await this.context.globalState.update(CONNECTED, undefined);
    this.disconnect();
    await this.open();
  }

  private async pairingCredential(): Promise<string | undefined> {
    const configured = vscode.workspace.getConfiguration('skirnir').get<string>('serverUrl', '').trim();
    if (!configured) {
      return this.server.createClientCredential(SCOPES.split(' '), CLIENT_LABEL);
    }
    // The server may be on another machine, where our command can't reach it.
    const link = await vscode.window.showInputBox({
      title: 'Connect the chat to T3',
      prompt: 'Paste a pairing link from "t3 pair" on the server',
      password: true,
      ignoreFocusOut: true,
    });
    return link ? (/#token=([^&\s]+)/.exec(link)?.[1] ?? link.trim()) : undefined;
  }

  /** The server's origin, while one is known. */
  private base(): string | undefined {
    return this.server.url && new URL(this.server.url).origin;
  }

  private async secretName(base: string): Promise<string> {
    return `live:${await serverKey(base)}`;
  }

  private async deleteToken(): Promise<void> {
    const base = this.base();
    if (base) {
      await this.context.secrets.delete(await this.secretName(base));
    }
  }

  /** The stored sign-in, unless it has expired. */
  private async storedToken(base: string): Promise<Token | undefined> {
    const stored = await this.context.secrets.get(await this.secretName(base));
    const token = stored ? parseToken(stored) : undefined;
    return token && token.expiresAt >= Date.now() ? token : undefined;
  }

  private async connect(): Promise<void> {
    await this.server.attach();
    const base = this.base();
    if (!base) {
      this.disconnect();
      // T3 may be started elsewhere, so keep looking while the view is open.
      this.later();
      return this.session.become({ name: 'stopped' });
    }
    if (this.session.connection) {
      return this.session.draw();
    }
    const token = await this.storedToken(base);
    if (!token) {
      return this.session.become({ name: 'connect' });
    }
    this.session.become({ name: 'connecting' });
    const connection: LiveConnection = await LiveConnection.open(base, token.accessToken, () => this.lost(connection));
    if (this.isDisposed) {
      return connection.close();
    }
    void this.context.globalState.update(CONNECTED, true);
    this.session.connection = connection;
    this.watchThreads(connection);
    if (this.view.isShowing()) {
      this.session.follow();
    }
    this.loadModels(connection);
  }

  private watchThreads(connection: LiveConnection): void {
    this.session.shell = new ShellState();
    connection.subscribe(
      'orchestration.subscribeShell',
      {},
      (value) => {
        this.session.shell.apply(value);
        this.session.become({ name: this.session.project() ? 'chat' : 'noProject' });
        this.view.handleThreadsChange();
      },
      (error) => this.session.fail(error)
    );
  }

  private loadModels(connection: LiveConnection): void {
    connection.call('server.getConfig', {}).then(
      (config) => {
        this.session.models = modelsFrom(config);
        this.session.tools = toolsFrom(config);
        this.session.draw();
        void this.session.loadBranches();
      },
      // Reading and replying still work; only starting a thread needs the models.
      (error: Error) => this.output.appendLine(`[skirnir] Chat: couldn't list models: ${error.message}`)
    );
  }

  private async handleOpenFailure(err: unknown): Promise<void> {
    if (err instanceof SignInRequired) {
      await this.deleteToken();
      this.session.become({ name: 'connect' });
    } else {
      await this.server.detachIfGone();
      this.session.fail(toError(err));
      this.later();
    }
  }

  private lost(connection: LiveConnection): void {
    // A socket we closed ourselves has already been let go.
    if (this.session.connection !== connection) {
      return;
    }
    this.session.release();
    this.session.become({ name: 'connecting' });
    this.view.handleThreadsChange();
    this.later();
  }

  private later(): void {
    clearTimeout(this.retry);
    this.retry = setTimeout(() => void this.open(), this.view.isShowing() ? RETRY_MS : HIDDEN_RETRY_MS);
  }
}
