// The chat tab in the secondary side bar. It holds the connection and the token; the page in
// media/ only draws what it is sent and reports clicks.
import { isString, listOf, record, text as textOf, toError } from './guards';
import { pastedImages } from './images';
import * as vscode from 'vscode';
import { randomBytes, randomUUID } from 'crypto';
import {
  ACCESS,
  Attachment,
  describeFile,
  exchangePairing,
  Item,
  LiveConnection,
  MAX_ATTACHMENTS,
  MAX_FILE_BYTES,
  MAX_IMAGE_BYTES,
  Model,
  ModelSelection,
  modelsFrom,
  OptionDescriptor,
  optionList,
  OptionValue,
  optionValues,
  Question,
  SCOPES,
  ShellState,
  ShellThread,
  ThreadState,
  withPromptOptions,
} from './live';
import { SignInRequired, parseToken } from './mcp';
import { openT3 } from './browser';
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
const SHOWN_CHARS = 20_000;
/** The model and access last used to start a thread in this folder. */
const CHOICE = 'chatChoice';

type Choice = ModelSelection & { access: string };

/** Something to go with the next message: a file or image to upload, or selected code to quote. */
type Pending = { id: string; label: string } & ({ file: vscode.Uri } | { image: Uint8Array } | { quote: string });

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
  private models: Model[] = [];
  private pending: Pending[] = [];
  /** A thread just started here, which the list may not show yet. */
  private launched?: string;
  private leaveThread?: () => void;
  private screen: Screen = { name: 'connecting' };
  private opening = false;
  private disposed = false;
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
        this.pending = [];
        this.show(undefined);
        this.draw();
        this.signal();
      })
    );
    // Watch from the start, so a waiting agent is noticed before the tab is ever opened.
    void this.open();
  }

  dispose(): void {
    this.disposed = true;
    this.disconnect();
    this.disposables.forEach((d) => {
      d.dispose();
    });
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    const media = vscode.Uri.joinPath(this.context.extensionUri, 'media');
    view.webview.options = { enableScripts: true, localResourceRoots: [media] };
    view.webview.html = page(view.webview, media);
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

  private get showing(): boolean {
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
        if (!this.showing) {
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
  async add(uri?: vscode.Uri, uris?: vscode.Uri[]): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    const selected =
      editor && !editor.selection.isEmpty && (!uri || uri.toString() === editor.document.uri.toString());
    if (selected && (uris?.length ?? 0) < 2) {
      this.addSelection();
    } else {
      const files = uris?.length ? uris : [uri ?? editor?.document.uri].filter((u) => u !== undefined);
      if (!files.length) {
        throw new Error('Open a file or select some code first.');
      }
      await this.addFiles(files);
    }
    await vscode.commands.executeCommand('skirnir.chat.focus');
  }

  private addSelection(): void {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.selection.isEmpty) {
      throw new Error('Select some code in the editor first.');
    }
    const path = vscode.workspace.asRelativePath(editor.document.uri, false);
    const { start, end } = editor.selection;
    // A selection ending at the start of a line doesn't include that line.
    const last = end.character === 0 && end.line > start.line ? end.line : end.line + 1;
    const text = editor.document.getText(editor.selection).replace(/\r?\n$/, '');
    const one = last === start.line + 1;
    const lines = one ? `${last}` : `${start.line + 1}-${last}`;
    // A fence longer than any in the selection, so the code can't close it early.
    const fence = '`'.repeat(Math.max(3, ...(text.match(/`+/g) ?? []).map((run) => run.length + 1)));
    this.keep({
      id: randomUUID(),
      label: `${path}:${lines}`,
      quote: `From ${path}, line${one ? '' : 's'} ${lines}:\n${fence}\n${text}\n${fence}`,
    });
  }

  private async addFiles(files: vscode.Uri[]): Promise<void> {
    for (const file of files) {
      const name = file.path.slice(file.path.lastIndexOf('/') + 1);
      const { type, size } = await vscode.workspace.fs.stat(file);
      const limit = describeFile(name).type === 'image' ? MAX_IMAGE_BYTES : MAX_FILE_BYTES;
      if (type & vscode.FileType.Directory) {
        throw new Error(`${name} is a folder. Attach files one by one.`);
      }
      if (!size || size > limit) {
        throw new Error(size ? `${name} is over T3's limit of ${limit / 1024 / 1024} MB.` : `${name} is empty.`);
      }
      if (!this.pending.some((p) => 'file' in p && p.file.toString() === file.toString())) {
        this.keep({ id: randomUUID(), label: name, file });
      }
    }
  }

  /** Images pasted or dropped on the page. */
  private addImages(sent: unknown): void {
    const taken = this.pending.map((p) => p.label);
    for (const { name, bytes } of pastedImages(sent, taken)) {
      this.keep({ id: randomUUID(), label: name, image: bytes });
    }
  }

  /** Images dragged from VS Code, which arrive as addresses of files. */
  private async addDropped(sent: unknown): Promise<void> {
    const files = listOf(sent, isString).map((address) => vscode.Uri.parse(address, true));
    const isImageFile = (file: vscode.Uri) =>
      ['file', 'vscode-remote'].includes(file.scheme) && describeFile(file.path).type === 'image';
    if (!files.length || !files.every(isImageFile)) {
      throw new Error('Only PNG, JPEG, GIF and WebP images can be dropped. Use ＋ File for other files.');
    }
    await this.addFiles(files);
  }

  private keep(item: Pending): void {
    if (this.pending.length >= MAX_ATTACHMENTS) {
      throw new Error(`A message can carry ${MAX_ATTACHMENTS} attachments at most.`);
    }
    this.pending.push(item);
    this.draw();
  }

  /** The message to send: the typed text with its quotes, and the files uploaded. */
  private async compose(connection: LiveConnection, typed: string, selection?: ModelSelection) {
    const going = [...this.pending];
    const quotes = going.flatMap((p) => ('quote' in p ? [p.quote] : []));
    const attachments: Attachment[] = [];
    for (const item of going) {
      if ('file' in item) {
        attachments.push(await connection.upload(item.label, await vscode.workspace.fs.readFile(item.file)));
      } else if ('image' in item) {
        attachments.push(await connection.upload(item.label, item.image));
      }
    }
    const model = selection && this.models.find((m) => modelKey(m) === modelKey(selection));
    const text = withPromptOptions([typed, ...quotes].filter(Boolean).join('\n\n'), model?.settings ?? [], selection?.options);
    return { text, attachments, sent: () => (this.pending = this.pending.filter((p) => !going.includes(p))) };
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
    const wanted =
      this.showing || Boolean(vscode.workspace.workspaceFolders?.length && this.context.globalState.get(CONNECTED));
    if (this.disposed || !wanted || this.opening) {
      return;
    }
    clearTimeout(this.retry);
    this.opening = true;
    try {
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
      const stored = await this.context.secrets.get(await this.secretName(base));
      const token = stored ? parseToken(stored) : undefined;
      if (!token || token.expiresAt < Date.now()) {
        return this.become({ name: 'connect' });
      }
      this.become({ name: 'connecting' });
      const connection: LiveConnection = await LiveConnection.open(base, token.accessToken, () => this.lost(connection));
      if (this.disposed) {
        return connection.close();
      }
      void this.context.globalState.update(CONNECTED, true);
      this.connection = connection;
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
      if (this.threadId && this.showing) {
        this.follow(this.threadId);
      }
      connection.call('server.getConfig', {}).then(
        (config) => {
          this.models = modelsFrom(config);
          this.draw();
        },
        // Reading and replying still work; only starting a thread needs the models.
        (error: Error) => this.output.appendLine(`[skirnir] Chat: couldn't list models: ${error.message}`)
      );
    } catch (err) {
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
    } finally {
      this.opening = false;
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
    this.retry = setTimeout(() => void this.open(), this.showing ? RETRY_MS : HIDDEN_RETRY_MS);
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

  private project() {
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
        return openT3(this.context, this.server, this.threadId ? { path: await this.threadPath(this.threadId) } : {});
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
        return this.addSelection();
      case 'addImages':
        return this.addImages(message.images);
      case 'addUris':
        return this.addDropped(message.uris);
      case 'detach':
        this.pending = this.pending.filter((p) => p.id !== message.itemId);
        return this.draw();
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

  private async handleSend(message: PageMessage): Promise<void> {
    const threadId = this.threadId;
    const typed = message.text?.trim() ?? '';
    if ((!typed && !this.pending.length) || !this.connection) {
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
      await this.addFiles(files);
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
    const { decision } = message;
    if (decision !== 'accept' && decision !== 'decline') {
      return;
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
    const first = typed.split('\n')[0] || this.pending[0]?.label || 'New thread';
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
    const sameModel = Boolean(current && modelKey(current) === model);
    if (chosen && (!sameModel || options !== undefined)) {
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

  /** The open thread's model and access, with the other choices. */
  private threadChoices(thread: ShellThread) {
    const current = thread.modelSelection && modelKey(thread.modelSelection);
    const models = this.models.map(modelChoice);
    // A model T3 no longer offers is still what this thread has.
    if (current && thread.modelSelection && !models.some((m) => m.value === current)) {
      const { model, instanceId } = thread.modelSelection;
      models.push({ value: current, label: model, group: instanceId, settings: [] });
    }
    const settings = this.models.find((m) => modelKey(m) === current)?.settings ?? [];
    return {
      models,
      model: current,
      values: optionValues(settings, thread.modelSelection?.options),
      access: ACCESS,
      chosenAccess: thread.runtimeMode,
      locked: Boolean(thread.activeRunId || this.thread.activeRunId),
    };
  }

  /** What the new thread pickers offer, and what they start on. */
  private newThreadChoices() {
    const project = this.project();
    const last = this.context.workspaceState.get<Choice>(CHOICE);
    const recent = project && this.shell.threadsOf(project.id)[0]?.modelSelection;
    const known = (selection?: ModelSelection | null) =>
      selection && this.models.find((m) => modelKey(m) === modelKey(selection));
    const model =
      known(last) ??
      known(project?.defaultModelSelection) ??
      known(recent) ??
      this.models.find((m) => m.isDefault) ??
      this.models[0];
    // Settings are only carried over from a choice made for this same model.
    const chosen = [last, project?.defaultModelSelection].find((s) => s && model && modelKey(s) === modelKey(model));
    return {
      models: this.models.map(modelChoice),
      model: model && modelKey(model),
      values: optionValues(model?.settings ?? [], chosen?.options),
      access: ACCESS,
      chosenAccess: last?.access ?? ACCESS[0].value,
      locked: false,
    };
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

  private picker(threads: ShellThread[]) {
    if (!this.threadId) {
      return this.newThreadChoices();
    }
    // A thread just started may not be listed yet.
    const thread = threads.find((t) => t.id === this.threadId);
    return thread && this.threadChoices(thread);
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
        needs: t.pendingRuntimeRequest !== null,
        working: t.activeRunId !== null,
      })),
      threadId: this.threadId,
      picker: this.picker(threads),
      pending: this.pending.map(({ id, label }) => ({ id, label })),
      loading: Boolean(this.threadId) && !this.thread.loaded,
      working: Boolean(this.threadId && this.thread.activeRunId),
      earlier: items.length > SHOWN_ITEMS,
      items: items.slice(-SHOWN_ITEMS).map((item) => this.slim(item)),
    };
  }

  /** The parts of an item the page draws, cut to size. What is being approved is never cut. */
  private slim(item: Item) {
    const cut = (value: unknown) => {
      if (value === undefined || value === null) {
        return undefined;
      }
      const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
      return text.length > SHOWN_CHARS ? `${text.slice(0, SHOWN_CHARS)}\n… (cut off; open in T3 for the rest)` : text;
    };
    return {
      id: item.id,
      type: item.type,
      status: item.status,
      title: item.title ?? undefined,
      text: cut(item.text ?? item.markdown),
      input: cut(item.input),
      output: cut(item.output),
      outputOmitted: item.outputOmitted,
      note: cut(item.message),
      fileName: item.fileName,
      additions: item.additions,
      deletions: item.deletions,
      toolName: item.toolName ?? undefined,
      steps: cut(item.steps),
      questions: item.questions,
      answers: item.questionAnswer?.answers,
      requestId: item.requestId,
      requestKind: item.requestKind,
      prompt: item.prompt,
      reason: item.reason,
      files: item.attachments?.map((a) => a.name),
      // T3 can go on listing a request as waiting after its run was stopped.
      // A question the agent doesn't wait on can still be answered after its item is complete.
      pending:
        Boolean(item.requestId && this.thread.isPending(item.requestId)) &&
        !(item.responseMode === 'message' ? ['cancelled', 'failed'] : ['completed', 'cancelled', 'failed']).includes(item.status),
    };
  }
}

interface PageMessage {
  readonly type: string;
  readonly threadId?: string;
  readonly requestId?: string;
  readonly itemId?: string;
  readonly text?: string;
  readonly decision?: string;
  readonly model?: string;
  readonly access?: string;
  readonly answers?: unknown;
  readonly options?: unknown;
  readonly images?: unknown;
  readonly uris?: unknown;
}

/** What the chat page sent, keeping only fields of the expected kind. */
function pageMessage(value: unknown): PageMessage {
  const message = record(value);
  return {
    type: textOf(message.type) ?? '',
    threadId: textOf(message.threadId),
    requestId: textOf(message.requestId),
    itemId: textOf(message.itemId),
    text: textOf(message.text),
    decision: textOf(message.decision),
    model: textOf(message.model),
    access: textOf(message.access),
    answers: message.answers,
    options: message.options,
    images: message.images,
    uris: message.uris,
  };
}

/** The page's answers to these questions: text, or a list for multiple choice. */
function answersFor(questions: Question[], given: unknown): Record<string, string | string[]> {
  const answers: Record<string, string | string[]> = {};
  for (const question of questions) {
    const value = record(given)[question.id];
    const texts = (Array.isArray(value) ? value : [value]).filter((v): v is string => typeof v === 'string' && v.trim() !== '');
    if (texts.length) {
      answers[question.id] = question.multiSelect ? texts : texts[0];
    } else if (question.required !== false) {
      throw new Error(`Answer "${question.question}" first.`);
    }
  }
  if (!questions.length) {
    throw new Error('That question is no longer waiting for an answer.');
  }
  return answers;
}

/** A model as the page lists it, with the settings it offers. */
function modelChoice(model: Model): { value: string; label: string; group: string; settings: OptionDescriptor[] } {
  return { value: modelKey(model), label: model.name, group: model.provider, settings: model.settings };
}

/** The selection T3 stores: the model, with any settings the page chose for it. */
function selectionFor(model: Model, values: unknown): ModelSelection & { options?: OptionValue[] } {
  const options = optionList(model.settings, values);
  return { instanceId: model.instanceId, model: model.model, ...(options.length ? { options } : {}) };
}

function modelKey(selection: ModelSelection): string {
  return `${selection.instanceId}\n${selection.model}`;
}

function page(webview: vscode.Webview, media: vscode.Uri): string {
  const nonce = randomBytes(16).toString('base64');
  const file = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(media, name)).toString();
  // No images, links or outside resources: what an agent writes can't make the page load anything.
  const policy = `default-src 'none'; style-src ${webview.cspSource}; script-src 'nonce-${nonce}'`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<link rel="stylesheet" href="${file('chat.css')}">
</head>
<body>
<header id="bar" hidden>
  <select id="threads" aria-label="Thread"></select>
  <button id="new" class="quiet" title="New thread">＋</button>
  <button id="open" class="quiet" title="Open in T3">↗</button>
</header>
<main id="log" aria-live="polite"></main>
<p id="problem" role="alert" hidden></p>
<footer id="composer" hidden>
  <div id="working" hidden>Working…</div>
  <div id="chips" hidden></div>
  <textarea id="input" rows="3"></textarea>
  <div id="picker" class="row" hidden>
    <select id="model" aria-label="Model"></select>
    <select id="access" aria-label="Access" title="What the agent may do without asking"></select>
  </div>
  <div id="options" class="row" hidden></div>
  <div class="row">
    <button id="addFile" class="quiet" title="Attach files">＋ File</button>
    <button id="addSelection" class="quiet" title="Attach the code selected in the editor">＋ Selection</button>
    <button id="stop" class="quiet" hidden>Stop</button>
    <button id="send">Send</button>
  </div>
</footer>
<script nonce="${nonce}" src="${file('chat.js')}"></script>
</body>
</html>`;
}
