// The activity bar view: this folder's T3 threads, built on T3's MCP interface.
// Approving what an agent wants to do isn't possible over MCP, so that stays in T3's own page.
import * as vscode from 'vscode';
import { toError } from './guards';
import { McpClient, parseToken, signIn, SignInRequired } from './mcp';
import { openT3 } from './browser';
import { currentFolder, onDidChangeFolder } from './folder';
import { T3Server } from './server';
import { samePath, serverKey } from './t3env';
import {
  ACTIVE,
  canBeWaiting,
  describe,
  isCapabilities,
  isProjectPage,
  isQuestionList,
  isRequestList,
  isThreadDetail,
  isThreadList,
  ModelSelection,
  openQuestions,
  Project,
  ProjectPage,
  Thread,
} from './threadData';
import { ask, treeItem } from './threadUi';

export type { Thread } from './threadData';

const REFRESH_MS = 5000;
const SCHEME = 't3thread';

export class ThreadsView implements vscode.TreeDataProvider<Thread>, vscode.TextDocumentContentProvider, vscode.Disposable {
  private readonly view: vscode.TreeView<Thread>;
  private readonly treeChanged = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.treeChanged.event;
  private readonly documentChanged = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChange = this.documentChanged.event;
  private readonly disposables: vscode.Disposable[] = [];

  private threads: readonly Thread[] = [];
  private client?: McpClient;
  private lastNote?: string;
  private clientToken?: string;
  /** The folder this view already tried to add as a T3 project. */
  private addedFolder?: string;
  private project?: Project;
  private timer?: NodeJS.Timeout;
  private refreshing?: Promise<void>;
  /** Finished threads found to have no open question, with the version that was checked. */
  private readonly noQuestion = new Map<string, string>();

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly server: T3Server,
    private readonly output: vscode.OutputChannel
  ) {
    this.view = vscode.window.createTreeView('skirnir.threads', { treeDataProvider: this });
    this.disposables.push(
      this.view,
      vscode.workspace.registerTextDocumentContentProvider(SCHEME, this),
      this.view.onDidChangeVisibility((e) => (e.visible ? void this.refresh() : this.stopPolling())),
      server.onDidChange(() => void this.refresh()),
      vscode.workspace.onDidChangeWorkspaceFolders(() => void this.refresh()),
      onDidChangeFolder(() => void this.refresh())
    );
    void this.refresh();
  }

  dispose(): void {
    this.stopPolling();
    this.disposables.forEach((d) => {
      d.dispose();
    });
  }

  getChildren(parent?: Thread): Thread[] {
    return parent ? [] : [...this.threads];
  }

  getTreeItem(thread: Thread): vscode.TreeItem {
    return treeItem(thread);
  }

  /** Reloads the list and updates what the view says when there is nothing to show. */
  refresh(): Promise<void> {
    this.refreshing ??= this.load().finally(() => {
      this.refreshing = undefined;
      this.schedule();
    });
    return this.refreshing;
  }

  private async load(): Promise<void> {
    try {
      await this.server.attach();
      const client = await this.connect();
      if (!client) {
        return;
      }
      this.project = await this.findOrAddProject(client);
      if (!this.project) {
        this.show('noProject');
        return;
      }
      this.showThreads(await this.loadThreads(client, this.project.id));
    } catch (err) {
      await this.handleLoadError(err);
    }
  }

  /** This folder's project, added to T3 first if need be. */
  private async findOrAddProject(client: McpClient): Promise<Project | undefined> {
    const found = await this.findProject(client);
    // Only once someone is looking: a window where Skírnir goes unused adds nothing to T3.
    const folder = currentFolder();
    if (found || !folder || !this.view.visible || this.addedFolder === folder) {
      return found;
    }
    this.addedFolder = folder;
    await this.server.addWorkspaceProject();
    return this.findProject(client);
  }

  /** The project's threads, each with what it is waiting for. */
  private async loadThreads(client: McpClient, projectId: string): Promise<Thread[]> {
    const { threads } = await client.read('t3_thread_list', isThreadList, { projectId, limit: 30 });
    // The list doesn't say what is waiting for the person, so look closer.
    return Promise.all(
      threads.map(async (thread) => {
        if (ACTIVE.includes(thread.status)) {
          return { ...thread, needs: await this.needs(client, thread.threadId) };
        }
        return canBeWaiting(thread.status) ? { ...thread, needs: await this.openQuestion(client, thread) } : thread;
      })
    );
  }

  private showThreads(threads: readonly Thread[]): void {
    this.threads = threads;
    this.show(threads.length ? 'ready' : 'empty');
    const waiting = threads.filter((t) => t.needs).length;
    this.view.badge = waiting ? { value: waiting, tooltip: `${waiting} T3 thread(s) waiting for you` } : undefined;
    for (const document of vscode.workspace.textDocuments) {
      if (document.uri.scheme === SCHEME) {
        this.documentChanged.fire(document.uri);
      }
    }
  }

  private async handleLoadError(err: unknown): Promise<void> {
    if (err instanceof SignInRequired) {
      this.note('T3 rejected the stored sign-in (HTTP 401), so it is removed.');
      await this.forgetToken();
      this.show('signedOut');
      return;
    }
    if (await this.server.detachIfGone()) {
      this.show('stopped');
      return;
    }
    this.output.appendLine(`[skirnir] Couldn't load threads: ${toError(err).message}`);
    this.show('unreachable');
  }

  private show(state: 'stopped' | 'signedOut' | 'noProject' | 'empty' | 'ready' | 'unreachable'): void {
    if (state !== 'ready') {
      this.threads = [];
      this.view.badge = undefined;
    }
    void vscode.commands.executeCommand('setContext', 'skirnir.view', state);
    this.treeChanged.fire();
  }

  private schedule(): void {
    this.stopPolling();
    if (this.view.visible) {
      this.timer = setTimeout(() => void this.refresh(), REFRESH_MS);
    }
  }

  private stopPolling(): void {
    clearTimeout(this.timer);
  }

  /** Logs what happens to the sign-in. The view refreshes every few seconds, so repeats are left out. */
  private note(message: string): void {
    if (message !== this.lastNote) {
      this.lastNote = message;
      this.output.appendLine(`[skirnir] ${new Date().toISOString()} ${message}`);
    }
  }

  /** A signed-in client for the running server, or nothing if there is no server or no token. */
  private async connect(): Promise<McpClient | undefined> {
    const base = this.server.url && new URL(this.server.url).origin;
    if (!base) {
      this.show('stopped');
      return undefined;
    }
    const key = await secretKey(base);
    let stored = await this.context.secrets.get(key);
    if (!stored) {
      // Before 0.3.8 every sign-in was filed under the address.
      stored = await this.context.secrets.get(addressKey(base));
      if (stored) {
        await this.context.secrets.store(key, stored);
        await this.context.secrets.delete(addressKey(base));
      }
    }
    const token = stored ? parseToken(stored) : undefined;
    if (!token || token.expiresAt < Date.now()) {
      this.note(
        token
          ? `The sign-in for ${base} expired on ${new Date(token.expiresAt).toISOString()}.`
          : `No sign-in is stored for ${base}.`
      );
      this.client = undefined;
      this.show('signedOut');
      return undefined;
    }
    this.note(`Using the stored sign-in for ${base}.`);
    if (this.client?.base !== base || this.clientToken !== token.accessToken) {
      this.client = new McpClient(base, token.accessToken);
      this.clientToken = token.accessToken;
    }
    return this.client;
  }

  private signInAbort: AbortController | undefined;

  /** Stops a sign-in that is waiting for approval. */
  cancelSignIn(): void {
    this.signInAbort?.abort();
    this.signInAbort = undefined;
  }

  async signIn(): Promise<void> {
    const base = new URL(await this.server.start()).origin;
    // Not a notification: while one is showing, the editor's built-in browser (VS Code, VSCodium)
    // pauses, so the person could not click Approve in the T3 tab. The status bar waits quietly.
    this.cancelSignIn();
    const abort = new AbortController();
    this.signInAbort = abort;
    const waiting = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
    waiting.text = '$(sync~spin) Skírnir: approve access in the T3 tab';
    waiting.tooltip = 'Click to cancel the sign-in';
    waiting.command = 'skirnir.cancelSignIn';
    waiting.show();
    let token: Awaited<ReturnType<typeof signIn>>;
    try {
      // Log the browser in to T3 again each time, so Approve works with one click. Skírnir only
      // remembers that it paired once; the browser's own login can be gone (VSCodium), and the
      // approval page then wants a sign-in code typed in.
      await openT3(this.context, this.server, { shouldForcePair: true });
      await new Promise((resolve) => setTimeout(resolve, 2500));
      token = await signIn(
        base,
        (url) => this.openPage(url),
        async (url) => (await vscode.env.asExternalUri(vscode.Uri.parse(url))).toString(true),
        abort.signal
      );
    } finally {
      waiting.dispose();
      if (this.signInAbort === abort) {
        this.signInAbort = undefined;
      }
    }
    await this.context.secrets.store(await secretKey(base), JSON.stringify(token));
    this.note(`Signed in to ${base}.`);
    this.client = undefined;
    await this.refresh();
  }

  async signOut(): Promise<void> {
    this.note('Signed out on request.');
    await this.forgetToken();
    await this.refresh();
    void vscode.window.showInformationMessage(
      "Signed out. To revoke the access itself, use T3's Settings → Sharing & access."
    );
  }

  private async forgetToken(): Promise<void> {
    this.client = undefined;
    if (this.server.url) {
      const base = new URL(this.server.url).origin;
      await this.context.secrets.delete(await secretKey(base));
      await this.context.secrets.delete(addressKey(base));
    }
  }

  async newThread(context?: string): Promise<void> {
    const client = await this.requireClient();
    const project = this.project ?? (await this.findProject(client));
    if (!project) {
      throw new Error("This folder isn't a T3 project yet. Open a folder and restart the T3 server to add it.");
    }
    const message = await vscode.window.showInputBox({
      title: 'New T3 thread',
      prompt: context ? 'What should the agent do with it?' : 'What should the agent do?',
      ignoreFocusOut: true,
    });
    if (!message?.trim()) {
      return;
    }
    const modelSelection = project.defaultModelSelection ?? (await this.pickModel(client));
    if (!modelSelection) {
      return;
    }
    await client.call('t3_thread_launch', {
      projectId: project.id,
      title: message.trim().split('\n')[0].slice(0, 80),
      message: context ? `${message}\n\n${context}` : message,
      modelSelection,
    });
    await this.refresh();
  }

  /** Starts a thread about the selected code, or about a file picked in the explorer. */
  async sendToThread(uri?: vscode.Uri): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    const hasSelection =
      editor && !editor.selection.isEmpty && (!uri || uri.toString() === editor.document.uri.toString());
    const target = uri ?? editor?.document.uri;
    if (!target) {
      throw new Error('Open a file or select some code first.');
    }
    const path = vscode.workspace.asRelativePath(target, false);
    if (!hasSelection) {
      return this.newThread(`File: ${path}`);
    }
    const { start, end } = editor.selection;
    const text = editor.document.getText(editor.selection);
    // A fence longer than any in the selection, so the code can't close it early.
    const fence = '`'.repeat(Math.max(3, ...(text.match(/`+/g) ?? []).map((run) => run.length + 1)));
    return this.newThread(`From ${path}, lines ${start.line + 1}-${end.line + 1}:\n${fence}\n${text}\n${fence}`);
  }

  async reply(thread?: Thread): Promise<void> {
    const client = await this.requireClient();
    thread ??= await this.pickThread();
    if (!thread) {
      return;
    }
    const message = await vscode.window.showInputBox({ title: `Reply to "${thread.title}"`, ignoreFocusOut: true });
    if (!message?.trim()) {
      return;
    }
    await client.call('t3_thread_send', { threadId: thread.threadId, message, mode: 'auto' });
    await this.refresh();
  }

  async interrupt(thread?: Thread): Promise<void> {
    const client = await this.requireClient();
    thread ??= await this.pickThread();
    if (!thread) {
      return;
    }
    await client.call('t3_thread_interrupt', { threadId: thread.threadId });
    await this.refresh();
  }

  async answer(thread?: Thread): Promise<void> {
    const client = await this.requireClient();
    thread ??= await this.pickThread();
    if (!thread) {
      return;
    }
    const { requestIds } = await client.read('t3_pending_request', isRequestList, {
      action: 'list',
      threadId: thread.threadId,
    });
    if (!requestIds.length) {
      return this.openInT3(thread);
    }
    const requestId = requestIds[0];
    const { questions } = await client.read('t3_pending_request', isQuestionList, {
      action: 'read',
      threadId: thread.threadId,
      requestId,
    });
    const answers: Record<string, string | string[]> = {};
    for (const question of questions) {
      const answer = await ask(question);
      if (answer === undefined) {
        return;
      }
      answers[question.id] = answer;
    }
    await client.call('t3_pending_request', { action: 'respond', threadId: thread.threadId, requestId, answers });
    await this.refresh();
  }

  async showThread(thread?: Thread): Promise<void> {
    thread ??= await this.pickThread();
    if (!thread) {
      return;
    }
    const name = thread.title.replace(/[\\/:*?"<>|#%]+/g, ' ').trim() || 'thread';
    const uri = vscode.Uri.from({ scheme: SCHEME, path: `/${name}.md`, query: thread.threadId });
    this.documentChanged.fire(uri);
    const document = await vscode.workspace.openTextDocument(uri);
    // Shown as text, not a rendered preview: agent output shouldn't load images or links by itself.
    await vscode.window.showTextDocument(document, { preview: true });
  }

  async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
    try {
      const client = await this.requireClient();
      const { thread, items, earlierPosition } = await client.read('t3_thread_read', isThreadDetail, {
        threadId: uri.query,
        limit: 50,
        maxCharsPerItem: 20000,
      });
      const messages = [...items]
        .sort((a, b) => a.position - b.position)
        .filter((item) => item.text)
        .map((item) => {
          const who = item.type === 'user_message' ? 'You' : item.type === 'assistant_message' ? 'Agent' : item.type;
          return `## ${who}\n\n${item.text}${item.textTruncated ? '\n\n*(cut off; open in T3 for the rest)*' : ''}`;
        });
      // A question isn't a message, so without this the document wouldn't show what is being asked.
      const asked = canBeWaiting(thread.status) ? await openQuestions(client, uri.query) : [];
      // Not pendingRequestCount: T3 keeps counting an unanswered approval after its run was stopped.
      const needs = asked.length ? 'answer' : this.threads.find((t) => t.threadId === uri.query)?.needs;
      messages.push(...asked.map(describe));
      if (asked.length) {
        messages.push('*To answer, use **Answer or Approve** on this thread in the Skírnir view.*');
      }
      const waiting = needs ? ` · **needs your ${needs}**` : '';
      const earlier = earlierPosition != null ? '*(older messages: open in T3)*\n\n' : '';
      return `# ${thread.title}\n\n${thread.status} · ${thread.model}${waiting}\n\n${earlier}${messages.join('\n\n')}\n`;
    } catch (err) {
      return `Couldn't read this thread: ${toError(err).message}\n`;
    }
  }

  /** Opens the thread in T3's own page, for approvals and the full chat. */
  async openInT3(thread?: Thread): Promise<void> {
    thread ??= await this.pickThread();
    if (thread) {
      await openT3(this.context, this.server, { path: new URL(thread.link).pathname });
    }
  }

  private async openPage(url: string): Promise<void> {
    const parsed = new URL(url);
    await openT3(this.context, this.server, { path: parsed.pathname + parsed.search });
  }

  private async requireClient(): Promise<McpClient> {
    await this.server.start();
    const client = await this.connect();
    if (!client) {
      throw new SignInRequired();
    }
    return client;
  }

  private async findProject(client: McpClient): Promise<Project | undefined> {
    const folder = currentFolder();
    if (!folder) {
      return undefined;
    }
    let cursor: unknown;
    do {
      const page: ProjectPage = await client.read('t3_project_list', isProjectPage, cursor == null ? {} : { cursor });
      const match = page.projects.find((p) => samePath(p.workspaceRoot, folder));
      if (match) {
        return match;
      }
      cursor = page.nextCursor;
    } while (cursor != null);
    return undefined;
  }

  private async pickModel(client: McpClient): Promise<ModelSelection | undefined> {
    const { providers } = await client.read('orchestrator_capabilities', isCapabilities);
    const choices = providers.flatMap((provider) =>
      provider.models.map((model) => ({
        label: model.label ?? model.id,
        description: provider.displayName,
        selection: { instanceId: provider.providerInstanceId, model: model.id },
      }))
    );
    if (!choices.length) {
      throw new Error('T3 has no agent ready to use. Sign in to one in T3 first.');
    }
    // Offer last time's choice first.
    const last = this.context.workspaceState.get<ModelSelection>('lastModel');
    const isLast = (s: ModelSelection) => s.instanceId === last?.instanceId && s.model === last?.model;
    choices.sort((a, b) => Number(isLast(b.selection)) - Number(isLast(a.selection)));
    const picked = await vscode.window.showQuickPick(choices, { title: 'Model for this thread', matchOnDescription: true });
    if (picked) {
      await this.context.workspaceState.update('lastModel', picked.selection);
    }
    return picked?.selection;
  }

  private async pickThread(): Promise<Thread | undefined> {
    await this.refresh();
    if (!this.threads.length) {
      throw new Error('There are no T3 threads for this folder (or you are not signed in).');
    }
    const picked = await vscode.window.showQuickPick(
      this.threads.map((thread) => ({ label: thread.title, description: thread.needs ?? thread.status, thread }))
    );
    return picked?.thread;
  }

  /** Some agents ask a question and end their turn, leaving it open on a finished thread. */
  private async openQuestion(client: McpClient, thread: Thread): Promise<Thread['needs']> {
    if (this.noQuestion.get(thread.threadId) === thread.updatedAt) {
      return undefined;
    }
    const { requestIds } = await client.read('t3_pending_request', isRequestList, {
      action: 'list',
      threadId: thread.threadId,
    });
    if (requestIds.length) {
      return 'answer';
    }
    this.noQuestion.set(thread.threadId, thread.updatedAt);
    return undefined;
  }

  private async needs(client: McpClient, threadId: string): Promise<Thread['needs']> {
    const { thread } = await client.read('t3_thread_read', isThreadDetail, { threadId, limit: 1, maxCharsPerItem: 1 });
    if (!thread.pendingRequestCount) {
      return undefined;
    }
    // Questions are listed here; permission requests are not.
    const { requestIds } = await client.read('t3_pending_request', isRequestList, { action: 'list', threadId });
    return requestIds.length ? 'answer' : 'approval';
  }
}

/**
 * Where a server's sign-in is kept. A server on this machine can come back on another port, so it
 * is known by its T3 environment instead. A server elsewhere stays tied to its address.
 */
async function secretKey(base: string): Promise<string> {
  return `mcpToken:${await serverKey(base)}`;
}

function addressKey(base: string): string {
  return `mcpToken:${base}`;
}
