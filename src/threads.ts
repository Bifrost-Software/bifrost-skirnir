// The activity bar view: this folder's T3 threads, built on T3's MCP interface.
// Approving what an agent wants to do isn't possible over MCP, so that stays in T3's own page.
import * as vscode from 'vscode';
import { hasStrings, isArrayOf, isRecord, isString, record, text as textOf, toError } from './guards';
import { McpClient, parseToken, signIn, SignInRequired } from './mcp';
import { openT3 } from './browser';
import { T3Server } from './server';

const REFRESH_MS = 5000;
const SCHEME = 't3thread';

type Status =
  | 'idle'
  | 'preparing'
  | 'queued'
  | 'starting'
  | 'running'
  | 'waiting'
  | 'completed'
  | 'interrupted'
  | 'failed'
  | 'cancelled'
  | 'rolled_back';

const ACTIVE: Status[] = ['preparing', 'queued', 'starting', 'running', 'waiting'];

export interface Thread {
  threadId: string;
  title: string;
  status: Status;
  model: string;
  link: string;
  updatedAt: string;
  /** What the agent is waiting for, if anything. */
  needs?: 'answer' | 'approval';
}

interface Project {
  id: string;
  workspaceRoot: string;
  defaultModelSelection: ModelSelection | null;
}

interface ModelSelection {
  instanceId: string;
  model: string;
}

interface Question {
  id: string;
  header: string;
  question: string;
  options: { label: string; description: string; value?: string }[];
  multiSelect?: boolean;
  allowCustomAnswer?: boolean;
}

interface ThreadDetail {
  thread: Thread & { pendingRequestCount: number };
  items: { position: number; type: string; text?: string; textTruncated?: boolean }[];
  earlierPosition?: number | null;
}

interface ProjectPage {
  projects: Project[];
  nextCursor?: unknown;
}

interface Capabilities {
  providers: { providerInstanceId: string; displayName: string; models: { id: string; label?: string }[] }[];
}

function isThread(value: unknown): value is Thread {
  return hasStrings(value, 'threadId', 'title', 'status', 'model', 'updatedAt');
}

function isThreadList(value: unknown): value is { threads: Thread[] } {
  return isRecord(value) && isArrayOf(value.threads, isThread);
}

function isRequestList(value: unknown): value is { requestIds: string[] } {
  return isRecord(value) && isArrayOf(value.requestIds, isString);
}

function isOption(value: unknown): value is Question['options'][number] {
  return hasStrings(value, 'label');
}

function isQuestion(value: unknown): value is Question {
  return isRecord(value) && hasStrings(value, 'id', 'question') && isArrayOf(value.options, isOption);
}

function isQuestionList(value: unknown): value is { questions: Question[] } {
  return isRecord(value) && isArrayOf(value.questions, isQuestion);
}

function isEntry(value: unknown): value is ThreadDetail['items'][number] {
  return isRecord(value) && typeof value.type === 'string' && typeof value.position === 'number';
}

function isThreadDetail(value: unknown): value is ThreadDetail {
  return isRecord(value) && isThread(value.thread) && isArrayOf(value.items, isEntry);
}

function isProject(value: unknown): value is Project {
  return hasStrings(value, 'id', 'workspaceRoot');
}

function isProjectPage(value: unknown): value is ProjectPage {
  return isRecord(value) && isArrayOf(value.projects, isProject);
}

function isModel(value: unknown): value is { id: string } {
  return hasStrings(value, 'id');
}

function isProvider(value: unknown): value is Capabilities['providers'][number] {
  return isRecord(value) && hasStrings(value, 'providerInstanceId') && isArrayOf(value.models, isModel);
}

function isCapabilities(value: unknown): value is Capabilities {
  return isRecord(value) && isArrayOf(value.providers, isProvider);
}

export class ThreadsView implements vscode.TreeDataProvider<Thread>, vscode.TextDocumentContentProvider, vscode.Disposable {
  private readonly view: vscode.TreeView<Thread>;
  private readonly treeChanged = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.treeChanged.event;
  private readonly documentChanged = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChange = this.documentChanged.event;
  private readonly disposables: vscode.Disposable[] = [];

  private threads: Thread[] = [];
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
      vscode.workspace.onDidChangeWorkspaceFolders(() => void this.refresh())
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
    return parent ? [] : this.threads;
  }

  getTreeItem(thread: Thread): vscode.TreeItem {
    // What a thread needs goes first: a long title pushes the description out of a narrow view.
    const item = new vscode.TreeItem(thread.needs ? `Needs ${thread.needs}: ${thread.title}` : thread.title);
    item.id = thread.threadId;
    const state = thread.needs ? `needs your ${thread.needs}` : thread.status.replace('_', ' ');
    item.description = thread.needs ? age(thread.updatedAt) : `${state} · ${age(thread.updatedAt)}`;
    item.tooltip = `${thread.title}\n${state}\n${thread.model}`;
    item.iconPath = icon(thread);
    item.contextValue = ['thread', ACTIVE.includes(thread.status) ? 'active' : '', thread.needs ?? ''].join(' ');
    item.command = { command: 'skirnir.showThread', title: 'Show Messages', arguments: [thread] };
    return item;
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
      this.project = await this.findProject(client);
      // Only once someone is looking: a window where Skírnir goes unused adds nothing to T3.
      const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      if (!this.project && folder && this.view.visible && this.addedFolder !== folder) {
        this.addedFolder = folder;
        await this.server.addWorkspaceProject();
        this.project = await this.findProject(client);
      }
      if (!this.project) {
        this.show('noProject');
        return;
      }
      const { threads } = await client.read('t3_thread_list', isThreadList, {
        projectId: this.project.id,
        limit: 30,
      });
      // The list doesn't say what is waiting for the person, so look closer.
      await Promise.all(
        threads.map(async (t) => {
          if (ACTIVE.includes(t.status)) {
            t.needs = await this.needs(client, t.threadId);
          } else if (canBeWaiting(t.status)) {
            t.needs = await this.openQuestion(client, t);
          }
        })
      );
      this.threads = threads;
      this.show(threads.length ? 'ready' : 'empty');
      const waiting = threads.filter((t) => t.needs).length;
      this.view.badge = waiting ? { value: waiting, tooltip: `${waiting} T3 thread(s) waiting for you` } : undefined;
      for (const document of vscode.workspace.textDocuments) {
        if (document.uri.scheme === SCHEME) {
          this.documentChanged.fire(document.uri);
        }
      }
    } catch (err) {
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

  async signIn(): Promise<void> {
    const base = new URL(await this.server.start()).origin;
    const token = await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: 'Approve access in the T3 tab that opens…',
        cancellable: true,
      },
      async (_progress, cancel) => {
        // A browser that is already logged in to T3 can approve with one click.
        await openT3(this.context, this.server);
        await new Promise((resolve) => setTimeout(resolve, 2500));
        const abort = new AbortController();
        cancel.onCancellationRequested(() => abort.abort());
        return signIn(
          base,
          (url) => this.openPage(url),
          async (url) => (await vscode.env.asExternalUri(vscode.Uri.parse(url))).toString(true),
          abort.signal
        );
      }
    );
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
    const selection = editor && !editor.selection.isEmpty && (!uri || uri.toString() === editor.document.uri.toString());
    const target = uri ?? editor?.document.uri;
    if (!target) {
      throw new Error('Open a file or select some code first.');
    }
    const path = vscode.workspace.asRelativePath(target, false);
    if (!selection) {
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
    const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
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

/** Whether a question can still be open: not after a run was stopped or failed. */
function canBeWaiting(status: Status): boolean {
  return ACTIVE.includes(status) || status === 'completed' || status === 'idle';
}

async function openQuestions(client: McpClient, threadId: string): Promise<Question[]> {
  const { requestIds } = await client.read('t3_pending_request', isRequestList, { action: 'list', threadId });
  const requests = await Promise.all(
    requestIds.map((requestId) =>
      client.read('t3_pending_request', isQuestionList, { action: 'read', threadId, requestId })
    )
  );
  return requests.flatMap((request) => request.questions);
}

/** One open question as Markdown. */
function describe(question: Question): string {
  const options = question.options.map((o) =>
    o.description && o.description !== o.label ? `- ${o.label}: ${o.description}` : `- ${o.label}`
  );
  return [`## Waiting for your answer`, question.question, options.join('\n')].filter(Boolean).join('\n\n');
}

async function ask(question: Question): Promise<string | string[] | undefined> {
  const title = question.header;
  const options = question.options.map((o) => ({ label: o.label, detail: o.description, value: o.value ?? o.label }));
  const type = () => vscode.window.showInputBox({ title, prompt: question.question, ignoreFocusOut: true });
  if (!options.length) {
    return type();
  }
  const other: { label: string; detail?: string; value?: string } = { label: 'Type another answer…', detail: '' };
  const items = question.allowCustomAnswer ? [...options, other] : options;
  const settings = { title, placeHolder: question.question, ignoreFocusOut: true };
  if (question.multiSelect) {
    const picked = await vscode.window.showQuickPick(options, { ...settings, canPickMany: true });
    return picked?.map((p) => p.value);
  }
  const picked = await vscode.window.showQuickPick(items, settings);
  return picked && (picked.value ?? type());
}

/**
 * Where a server's sign-in is kept. A server on this machine can come back on another port, so it
 * is known by its T3 environment instead. A server elsewhere stays tied to its address.
 */
async function secretKey(base: string): Promise<string> {
  return `mcpToken:${await serverKey(base)}`;
}

export async function serverKey(base: string): Promise<string> {
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(base).hostname)) {
    return base;
  }
  const response = await fetch(new URL('/.well-known/t3/environment', base), { signal: AbortSignal.timeout(3000) });
  const environmentId = textOf(record(await response.json()).environmentId);
  return environmentId ? `env:${environmentId}` : base;
}

function addressKey(base: string): string {
  return `mcpToken:${base}`;
}

export function samePath(a: string, b: string): boolean {
  const normal = (p: string) => {
    const trimmed = p.replace(/\\/g, '/').replace(/\/+$/, '');
    return process.platform === 'win32' ? trimmed.toLowerCase() : trimmed;
  };
  return normal(a) === normal(b);
}

function age(iso: string): string {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (minutes < 1) {
    return 'now';
  }
  if (minutes < 60) {
    return `${minutes}m`;
  }
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.round(hours / 24)}d`;
}

function icon(thread: Thread): vscode.ThemeIcon {
  if (thread.needs) {
    return new vscode.ThemeIcon('bell-dot', new vscode.ThemeColor('list.warningForeground'));
  }
  switch (thread.status) {
    case 'completed':
      return new vscode.ThemeIcon('pass');
    case 'failed':
      return new vscode.ThemeIcon('error', new vscode.ThemeColor('list.errorForeground'));
    case 'interrupted':
    case 'cancelled':
    case 'rolled_back':
      return new vscode.ThemeIcon('circle-slash');
    case 'idle':
      return new vscode.ThemeIcon('circle-outline');
    default:
      return new vscode.ThemeIcon('loading~spin');
  }
}
