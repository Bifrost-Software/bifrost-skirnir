// The chat tab in the secondary side bar. It holds the connection and the token; the page in
// media/ only draws what it is sent and reports clicks.
import * as vscode from 'vscode';
import { randomUUID } from 'crypto';
import { Attachments } from './attachments';
import { openT3 } from './browser';
import { chatPage } from './chatPage';
import { Choice, modelKey, newThreadChoices, Picker, selectionFor, threadChoices } from './choices';
import { record, text as textOf, toError } from './guards';
import {
  ACCESS,
  exchangePairing,
  LiveConnection,
  Model,
  ModelSelection,
  modelsFrom,
  SCOPES,
  ShellProject,
  ShellState,
  ShellThread,
  ThreadState,
  withPromptOptions,
} from './live';
import { SignInRequired, parseToken, Token } from './mcp';
import { answersFor, approvalChoices, itemForPage, PageMessage, pageMessage } from './pageData';
import { T3Server } from './server';
import { samePath, serverKey } from './threads';

const CLIENT_LABEL = 'Skírnir chat for VS Code';
const RETRY_MS = 3000;
/** Nobody is watching the tab, so there is less hurry. */
const HIDDEN_RETRY_MS = 30_000;
/** Set once the chat has connected, so that it is worth connecting before the tab is opened. */
const CONNECTED = 'chatConnected';
const DRAW_MS = 60;
/** Older items are left to T3's own page. */
const SHOWN_ITEMS = 200;
/** The model and access last used to start a thread in this folder. */
const CHOICE = 'chatChoice';

type Screen =
  | { name: 'stopped' | 'connect' | 'noProject' | 'connecting' }
  | { name: 'error'; message: string }
  | { name: 'chat' };

export class ChatView implements vscode.WebviewViewProvider, vscode.Disposable {
  private view?: vscode.WebviewView;
  private connection?: LiveConnection;
  private shell = new ShellState();
  private thread = new ThreadState();
  private threadId?: string;
  private models: readonly Model[] = [];
  private readonly attachments = new Attachments(() => this.draw());
  /** A thread just started here, which the list may not show yet. */
  private launched?: string;
  private leaveThread?: () => void;
  private screen: Screen = { name: 'connecting' };
  private isOpening = false;
  private isDisposed = false;
  /** Waiting requests already signalled, so each is announced once. */
  private readonly noticed = new Set<string>();
  private retry?: NodeJS.Timeout;
  private drawing?: NodeJS.Timeout;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly server: T3Server,
    private readonly output: vscode.OutputChannel
  ) {
    this.disposables.push(
      vscode.window.registerWebviewViewProvider('skirnir.chat', this),
      server.onDidChange(() => void this.open()),
      vscode.workspace.onDidChangeWorkspaceFolders(() => {
        this.attachments.clear();
        this.show(undefined);
        this.draw();
        this.signal();
      })
    );
    // Watch from the start, so a waiting agent is noticed before the tab is ever opened.
    void this.open();
  }

  dispose(): void {
    this.isDisposed = true;
    this.disconnect();
    this.disposables.forEach((d) => {
      d.dispose();
    });
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    const media = vscode.Uri.joinPath(this.context.extensionUri, 'media');
    view.webview.options = { enableScripts: true, localResourceRoots: [media] };
    view.webview.html = chatPage(view.webview, media);
    view.webview.onDidReceiveMessage((message: unknown) => void this.receive(pageMessage(message)));
    // Hidden, only the thread list is followed: enough to tell when an agent is waiting.
    view.onDidChangeVisibility(() => {
      if (view.visible) {
        if (this.threadId && !this.leaveThread) {
          this.follow(this.threadId);
        }
        void this.open();
      } else {
        this.unfollow();
      }
    });
    view.onDidDispose(() => {
      this.view = undefined;
      this.unfollow();
    });
    this.signal();
  }

  private get isShowing(): boolean {
    return this.view?.visible ?? false;
  }

  private unfollow(): void {
    this.leaveThread?.();
    this.leaveThread = undefined;
  }

  /** Counts waiting threads on the tab, and announces new ones while the tab is hidden. */
  private signal(): void {
    const project = this.connection && this.project();
    const waiting = project ? this.shell.threadsOf(project.id).filter((t) => t.pendingRuntimeRequest) : [];
    if (this.view) {
      this.view.badge = waiting.length
        ? { value: waiting.length, tooltip: `${waiting.length} T3 thread(s) waiting for you` }
        : undefined;
    }
    for (const thread of waiting) {
      const key = `${thread.id} ${thread.pendingRuntimeRequest?.createdAt}`;
      if (!this.noticed.has(key)) {
        this.noticed.add(key);
        if (!this.isShowing) {
          void this.announce(thread);
        }
      }
    }
  }

  private async announce(thread: ShellThread): Promise<void> {
    const what = thread.pendingRuntimeRequest?.kind === 'user_input' ? 'has a question for you' : 'needs your approval';
    const title = thread.title.length > 60 ? `${thread.title.slice(0, 60)}…` : thread.title;
    if (await vscode.window.showInformationMessage(`T3 thread "${title}" ${what}.`, 'Open Chat')) {
      await vscode.commands.executeCommand('skirnir.chat.focus');
      this.show(thread.id);
    }
  }

  /** From the editor or explorer menu: the selected code, or whole files, for the next message. */
  async add(uri?: vscode.Uri, uris?: readonly vscode.Uri[]): Promise<void> {
    await this.attachments.addFromMenu(uri, uris);
    await vscode.commands.executeCommand('skirnir.chat.focus');
  }

  /** The message to send: the typed text with its quotes, and the files uploaded. */
  private async compose(connection: LiveConnection, typed: string, selection?: ModelSelection) {
    const { quotes, attachments, sent } = await this.attachments.upload(connection);
    const model = selection && this.models.find((m) => modelKey(m) === modelKey(selection));
    const message = [typed, ...quotes].filter(Boolean).join('\n\n');
    const text = withPromptOptions(message, model?.settings ?? [], selection?.options);
    return { text, attachments, sent };
  }

  /** Removes the stored sign-in. The access itself is revoked in T3's settings. */
  async forget(): Promise<void> {
    const base = this.base();
    if (base) {
      await this.context.secrets.delete(await this.secretName(base));
    }
    await this.context.globalState.update(CONNECTED, undefined);
    this.disconnect();
    await this.open();
  }

  private base(): string | undefined {
    return this.server.url && new URL(this.server.url).origin;
  }

  private async secretName(base: string): Promise<string> {
    return `live:${await serverKey(base)}`;
  }

  /** Connects if a sign-in is stored; otherwise says what is missing. */
  private async open(): Promise<void> {
    // With the tab hidden, only a chat that has been used here before is worth watching.
    const isWanted =
      this.isShowing || Boolean(vscode.workspace.workspaceFolders?.length && this.context.globalState.get(CONNECTED));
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

  private async connect(): Promise<void> {
    await this.server.attach();
    const base = this.base();
    if (!base) {
      this.disconnect();
      // T3 may be started elsewhere, so keep looking while the view is open.
      this.later();
      return this.become({ name: 'stopped' });
    }
    if (this.connection) {
      return this.draw();
    }
    const token = await this.storedToken(base);
    if (!token) {
      return this.become({ name: 'connect' });
    }
    this.become({ name: 'connecting' });
    const connection: LiveConnection = await LiveConnection.open(base, token.accessToken, () => this.lost(connection));
    if (this.isDisposed) {
      return connection.close();
    }
    void this.context.globalState.update(CONNECTED, true);
    this.connection = connection;
    this.watchThreads(connection);
    if (this.threadId && this.isShowing) {
      this.follow(this.threadId);
    }
    this.loadModels(connection);
  }

  /** The stored sign-in, unless it has expired. */
  private async storedToken(base: string): Promise<Token | undefined> {
    const stored = await this.context.secrets.get(await this.secretName(base));
    const token = stored ? parseToken(stored) : undefined;
    return token && token.expiresAt >= Date.now() ? token : undefined;
  }

  private watchThreads(connection: LiveConnection): void {
    this.shell = new ShellState();
    connection.subscribe(
      'orchestration.subscribeShell',
      {},
      (value) => {
        this.shell.apply(value);
        this.screen = { name: this.project() ? 'chat' : 'noProject' };
        this.draw();
        this.signal();
      },
      (error) => this.failed(error)
    );
  }

  private loadModels(connection: LiveConnection): void {
    connection.call('server.getConfig', {}).then(
      (config) => {
        this.models = modelsFrom(config);
        this.draw();
      },
      // Reading and replying still work; only starting a thread needs the models.
      (error: Error) => this.output.appendLine(`[skirnir] Chat: couldn't list models: ${error.message}`)
    );
  }

  private async handleOpenFailure(err: unknown): Promise<void> {
    if (err instanceof SignInRequired) {
      const base = this.base();
      if (base) {
        await this.context.secrets.delete(await this.secretName(base));
      }
      this.become({ name: 'connect' });
    } else {
      await this.server.detachIfGone();
      this.failed(toError(err));
      this.later();
    }
  }

  private lost(connection: LiveConnection): void {
    // A socket we closed ourselves has already been let go.
    if (this.connection !== connection) {
      return;
    }
    this.connection = undefined;
    this.leaveThread = undefined;
    this.become({ name: 'connecting' });
    this.signal();
    this.later();
  }

  private later(): void {
    clearTimeout(this.retry);
    this.retry = setTimeout(() => void this.open(), this.isShowing ? RETRY_MS : HIDDEN_RETRY_MS);
  }

  private disconnect(): void {
    clearTimeout(this.retry);
    const connection = this.connection;
    this.connection = undefined;
    this.leaveThread = undefined;
    connection?.close();
    this.signal();
  }

  private failed(error: Error): void {
    this.output.appendLine(`[skirnir] Chat: ${error.message}`);
    this.become({ name: 'error', message: error.message });
  }

  private become(screen: Screen): void {
    this.screen = screen;
    this.draw();
  }

  /** Pairs with T3, asking for no more than the chat needs. Only ever runs from a click. */
  private async signIn(): Promise<void> {
    const base = new URL(await this.server.start()).origin;
    const configured = vscode.workspace.getConfiguration('skirnir').get<string>('serverUrl', '').trim();
    let credential: string | undefined;
    if (configured) {
      // The server may be on another machine, where our command can't reach it.
      const link = await vscode.window.showInputBox({
        title: 'Connect the chat to T3',
        prompt: 'Paste a pairing link from "t3 pair" on the server',
        password: true,
        ignoreFocusOut: true,
      });
      if (!link) {
        return;
      }
      credential = /#token=([^&\s]+)/.exec(link)?.[1] ?? link.trim();
    } else {
      credential = await this.server.createClientCredential(SCOPES.split(' '), CLIENT_LABEL);
    }
    const token = await exchangePairing(base, credential, CLIENT_LABEL);
    await this.context.secrets.store(await this.secretName(base), JSON.stringify(token));
    this.output.appendLine(`[skirnir] Chat connected to ${base} with: ${SCOPES}.`);
    this.disconnect();
    await this.open();
  }

  private project(): ShellProject | undefined {
    const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    return folder ? [...this.shell.projects.values()].find((p) => samePath(p.workspaceRoot, folder)) : undefined;
  }

  /** Switches the open thread. */
  private show(threadId: string | undefined): void {
    if (threadId === this.threadId) {
      return;
    }
    this.leaveThread?.();
    this.leaveThread = undefined;
    this.threadId = threadId;
    this.thread = new ThreadState();
    if (threadId) {
      this.follow(threadId);
    }
    this.draw();
  }

  private follow(threadId: string): void {
    this.leaveThread = this.connection?.subscribe(
      'orchestration.subscribeThread',
      { threadId },
      (value) => {
        this.thread.apply(value);
        this.draw();
      },
      (error) => this.failed(error)
    );
  }

  /** Messages from the page. Everything is checked against what we hold, not taken on trust. */
  private async receive(message: PageMessage): Promise<void> {
    try {
      await this.handle(message);
    } catch (err) {
      const text = toError(err).message;
      this.output.appendLine(`[skirnir] Chat: ${text}`);
      await this.view?.webview.postMessage({ type: 'problem', text });
      // Redraw, so a picker that couldn't be changed shows what the thread really has.
      this.draw();
    }
  }

  private async handle(message: PageMessage): Promise<unknown> {
    switch (message.type) {
      case 'ready':
        this.draw();
        return this.open();
      case 'start':
        await this.server.start();
        return this.open();
      case 'retry':
        this.disconnect();
        return this.open();
      case 'connect':
        return this.signIn();
      case 'addProject':
        return this.server.addWorkspaceProject();
      case 'select':
        return this.handleSelect(message);
      case 'openInT3':
        return this.handleOpenInT3();
      case 'send':
        return this.handleSend(message);
      case 'stop':
        return this.handleStop();
      default:
        return this.handleDetail(message);
    }
  }

  /** Messages about one item, setting, attachment or request. */
  private handleDetail(message: PageMessage): unknown {
    switch (message.type) {
      case 'output':
        return this.handleOutput(message);
      case 'change':
        return this.threadId && this.threadId === message.threadId
          ? this.change(this.threadId, message.model, message.access, message.options)
          : undefined;
      case 'attachFile':
        return this.handleAttachFile();
      case 'attachSelection':
        return this.attachments.addSelection();
      case 'addImages':
        return this.attachments.addImages(message.images);
      case 'addUris':
        return this.attachments.addDropped(message.uris);
      case 'detach':
        return this.attachments.remove(message.itemId);
      case 'decide':
        return this.handleDecision(message);
      case 'answer':
        return this.handleAnswer(message);
      default:
        return undefined;
    }
  }

  private handleSelect({ threadId }: PageMessage): void {
    const project = this.project();
    const isKnown = project && this.shell.threadsOf(project.id).some((t) => t.id === threadId);
    this.show(isKnown ? threadId : undefined);
  }

  private async handleOpenInT3(): Promise<void> {
    // The thread open at the click: another may be chosen while a server starts.
    const { threadId } = this;
    // The thread's address comes from the server, so it has to be up first.
    await this.server.start();
    await openT3(this.context, this.server, threadId ? { path: await this.threadPath(threadId) } : {});
  }

  private async handleSend(message: PageMessage): Promise<void> {
    const threadId = this.threadId;
    const typed = message.text?.trim() ?? '';
    if ((!typed && this.attachments.isEmpty) || !this.connection) {
      throw new Error('Not connected to T3, so nothing was sent.');
    }
    if (!threadId) {
      await this.launch(this.connection, typed, message.model, message.access, message.options);
      return;
    }
    const selection = this.shell.threads.get(threadId)?.modelSelection;
    const { text, attachments, sent } = await this.compose(this.connection, typed, selection);
    await this.connection.command({
      type: 'message.dispatch',
      createdBy: 'user',
      creationSource: 'web',
      threadId,
      messageId: randomUUID(),
      text,
      attachments,
      dispatchMode: { type: this.thread.activeRunId ? 'queue_after_active' : 'start_immediately' },
    });
    sent();
    this.draw();
    await this.view?.webview.postMessage({ type: 'sent' });
  }

  private async handleOutput({ itemId }: PageMessage): Promise<void> {
    const threadId = this.threadId;
    const thread = this.thread;
    if (threadId && itemId && thread.list().some((i) => i.id === itemId && i.outputOmitted)) {
      const result = await this.connection?.call('orchestration.getTurnItem', { threadId, itemId });
      thread.keepOutput(itemId, record(record(result).item).output ?? '(no output)');
      this.draw();
    }
  }

  private async handleAttachFile(): Promise<void> {
    const files = await vscode.window.showOpenDialog({
      title: 'Attach to the next message',
      openLabel: 'Attach',
      canSelectMany: true,
      defaultUri: vscode.workspace.workspaceFolders?.[0]?.uri,
    });
    if (files) {
      await this.attachments.addFiles(files);
    }
  }

  private async handleStop(): Promise<void> {
    const threadId = this.threadId;
    const runId = this.thread.activeRunId;
    if (threadId && runId) {
      await this.connection?.command({ type: 'run.interrupt', threadId, runId });
    }
  }

  /** The request the message is about: only one this thread waits on, and only the thread shown. */
  private waitingRequest(message: PageMessage, what: string): { threadId: string; requestId: string } {
    const { threadId } = this;
    const { requestId } = message;
    if (!threadId || threadId !== message.threadId || !requestId || !this.thread.isPending(requestId)) {
      throw new Error(`That ${what} is no longer waiting for an answer.`);
    }
    return { threadId, requestId };
  }

  private async handleDecision(message: PageMessage): Promise<void> {
    const { threadId, requestId } = this.waitingRequest(message, 'request');
    const asked = this.thread.list().find((i) => i.type === 'approval_request' && i.requestId === requestId);
    const decision = asked && approvalChoices(asked).find((c) => c.decision === message.decision)?.decision;
    if (!decision) {
      throw new Error("That choice isn't offered for this request.");
    }
    this.output.appendLine(`[skirnir] Chat: ${decision} in thread ${threadId}.`);
    await this.connection?.command({ type: 'runtime-request.respond', threadId, requestId, decision });
  }

  private async handleAnswer(message: PageMessage): Promise<void> {
    const { threadId, requestId } = this.waitingRequest(message, 'question');
    const asked = this.thread.list().find((i) => i.type === 'user_input_request' && i.requestId === requestId);
    const answers = answersFor(asked?.questions ?? [], message.answers);
    await this.connection?.command({ type: 'runtime-request.respond', threadId, requestId, answers });
  }

  /** Starts a thread in the open folder with its first message. */
  private async launch(connection: LiveConnection, typed: string, model?: string, access?: string, options?: unknown): Promise<void> {
    const project = this.project();
    const chosen = this.models.find((m) => modelKey(m) === model);
    if (!project || !chosen || !ACCESS.some((a) => a.value === access)) {
      throw new Error('Choose a model and access level first. Is an agent signed in in T3?');
    }
    const modelSelection = selectionFor(chosen, options);
    await this.context.workspaceState.update(CHOICE, { ...modelSelection, access });
    const first = typed.split('\n')[0] || this.attachments.firstLabel || 'New thread';
    const { text, attachments, sent } = await this.compose(connection, typed, modelSelection);
    const threadId = randomUUID();
    await connection.call('orchestration.launchThread', {
      commandId: randomUUID(),
      threadId,
      projectId: project.id,
      title: first.slice(0, 80),
      generateTitle: true,
      modelSelection,
      runtimeMode: access,
      interactionMode: 'default',
      workspaceStrategy: { type: 'root' },
      initialMessage: { messageId: randomUUID(), text, attachments },
    });
    sent();
    await this.view?.webview.postMessage({ type: 'sent' });
    this.launched = threadId;
    this.show(threadId);
  }

  /** Changes the open thread's model, its settings or its access, for the next turn. */
  private async change(threadId: string, model?: string, access?: string, options?: unknown): Promise<void> {
    const thread = this.shell.threads.get(threadId);
    if (!this.connection || !thread) {
      throw new Error('Not connected to this thread, so nothing was changed.');
    }
    if (thread.activeRunId || this.thread.activeRunId) {
      throw new Error('Wait until the agent is done, or stop it, before changing the model or access.');
    }
    const chosen = this.models.find((m) => modelKey(m) === model);
    const current = thread.modelSelection;
    const isSameModel = Boolean(current && modelKey(current) === model);
    if (chosen && (!isSameModel || options !== undefined)) {
      const modelSelection = selectionFor(chosen, options);
      await this.connection.command({ type: 'thread.model-selection.set', threadId, modelSelection });
      const settings = (modelSelection.options ?? []).map((o) => `${o.id}=${o.value}`).join(' ');
      this.output.appendLine(`[skirnir] Chat: thread ${threadId} now uses ${chosen.instanceId} ${chosen.model} ${settings}`);
    }
    if (ACCESS.some((a) => a.value === access) && access !== thread.runtimeMode) {
      await this.connection.command({ type: 'thread.runtime-mode.set', threadId, runtimeMode: access });
      this.output.appendLine(`[skirnir] Chat: thread ${threadId} now has access ${access}.`);
    }
  }

  private async threadPath(threadId: string): Promise<string> {
    const response = await fetch(new URL('/.well-known/t3/environment', this.base()), {
      signal: AbortSignal.timeout(3000),
    });
    const environmentId = textOf(record(await response.json()).environmentId);
    if (!environmentId) {
      throw new Error("T3 didn't say which environment it is.");
    }
    return `/${environmentId}/${encodeURIComponent(threadId)}`;
  }

  private picker(threads: readonly ShellThread[]): Picker | undefined {
    if (!this.threadId) {
      const project = this.project();
      const recent = project && this.shell.threadsOf(project.id)[0]?.modelSelection;
      return newThreadChoices(this.models, this.context.workspaceState.get<Choice>(CHOICE), project, recent);
    }
    // A thread just started may not be listed yet.
    const thread = threads.find((t) => t.id === this.threadId);
    return thread && threadChoices(thread, this.models, Boolean(this.thread.activeRunId));
  }

  /** Sends the page what to show. Updates come in bursts, so they are gathered briefly. */
  private draw(): void {
    this.drawing ??= setTimeout(() => {
      this.drawing = undefined;
      void this.view?.webview.postMessage({ type: 'state', state: this.state() });
    }, DRAW_MS);
  }

  private state() {
    if (this.screen.name !== 'chat') {
      return { screen: this.screen };
    }
    const project = this.project();
    const threads = project ? this.shell.threadsOf(project.id) : [];
    if (threads.some((t) => t.id === this.launched)) {
      this.launched = undefined;
    }
    // A thread deleted or archived elsewhere is let go.
    if (this.threadId && this.threadId !== this.launched && !threads.some((t) => t.id === this.threadId)) {
      this.leaveThread?.();
      this.leaveThread = undefined;
      this.threadId = undefined;
    }
    const items = this.threadId ? this.thread.list() : [];
    return {
      screen: this.screen,
      threads: threads.map((t) => ({
        id: t.id,
        title: t.title,
        hasRequest: t.pendingRuntimeRequest !== null,
        isWorking: t.activeRunId !== null,
      })),
      threadId: this.threadId,
      picker: this.picker(threads),
      pending: this.attachments.list,
      isLoading: Boolean(this.threadId) && !this.thread.isLoaded,
      isWorking: Boolean(this.threadId && this.thread.activeRunId),
      hasEarlier: items.length > SHOWN_ITEMS,
      items: items
        .slice(-SHOWN_ITEMS)
        .map((item) => itemForPage(item, Boolean(item.requestId && this.thread.isPending(item.requestId)))),
    };
  }
}
