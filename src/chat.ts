// The chat tab in the secondary side bar, or an editor tab where that bar is missing. The extension holds the connection and the token; the
// page in media/ only draws what it is sent and reports clicks.
import * as vscode from 'vscode';
import { Attachments } from './attachments';
import { ChatActions } from './chatActions';
import { currentFolder, onDidChangeFolder } from './folder';
import { matchFiles } from './fileMatch';
import { workspaceFiles } from './workspaceFiles';
import { ChatConnection } from './chatConnection';
import { WaitingNotices } from './chatNotices';
import { chatPage } from './chatPage';
import { ChatHome, chooseHome, focusCommand, Placement, usesEditorTab } from './chatHome';
import { ChatSession } from './chatSession';
import { pageState } from './chatState';
import { Choice, CHOICE_KEY } from './choices';
import { toError } from './guards';
import { PageMessage, pageMessage } from './pageData';
import { T3Server } from './server';

/** Updates come in bursts, so they are gathered this long before the page is drawn. */
const DRAW_MS = 60;

export class ChatView implements vscode.WebviewViewProvider, vscode.Disposable {
  private view?: vscode.WebviewView;
  /** The chat as an editor tab, for editors that have no secondary side bar. */
  private panel?: vscode.WebviewPanel;
  private drawing?: NodeJS.Timeout;
  /** Where this editor shows the chat view, worked out once at startup. */
  private readonly home: Promise<ChatHome> = chooseHome();
  private readonly session: ChatSession;
  private readonly connection: ChatConnection;
  private readonly actions: ChatActions;
  private readonly attachments = new Attachments(() => this.draw());
  private readonly notices = new WaitingNotices((threadId) => void this.show(threadId));
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly server: T3Server,
    private readonly output: vscode.OutputChannel
  ) {
    this.session = new ChatSession(output, () => this.draw());
    this.connection = new ChatConnection(context, server, output, this.session, {
      isShowing: () => this.isShowing,
      handleThreadsChange: () => this.signal(),
    });
    this.actions = new ChatActions(context, server, output, this.session, this.attachments, () =>
      this.post({ type: 'sent' })
    );
    this.disposables.push(
      vscode.window.registerWebviewViewProvider('skirnir.chat', this),
      vscode.window.registerWebviewViewProvider('skirnir.chatPanel', this),
      server.onDidChange(() => void this.connection.open()),
      onDidChangeFolder(() => {
        // Another folder of the same workspace: its threads are listed, the open thread stays.
        this.draw();
        void this.session.loadBranches();
        this.signal();
      }),
      vscode.workspace.onDidChangeWorkspaceFolders(() => {
        this.attachments.clear();
        this.session.show(undefined);
        this.draw();
        this.signal();
      })
    );
    // Watch from the start, so a waiting agent is noticed before the tab is ever opened.
    void this.connection.open();
  }

  dispose(): void {
    this.connection.dispose();
    this.disposables.forEach((d) => {
      d.dispose();
    });
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    this.fill(view);
    view.onDidChangeVisibility(() => this.handleVisibility(this.isShowing));
    view.onDidDispose(() => {
      this.view = undefined;
      this.session.unfollow();
    });
    this.signal();
  }

  /** Opens the chat as an editor tab. */
  openInEditor(): void {
    if (this.panel) {
      this.panel.reveal();
      return;
    }
    const media = vscode.Uri.joinPath(this.context.extensionUri, 'media');
    const panel = vscode.window.createWebviewPanel('skirnir.chatPanel', 'Skírnir', vscode.ViewColumn.Active, {
      enableScripts: true,
      localResourceRoots: [media],
      retainContextWhenHidden: true,
    });
    panel.iconPath = vscode.Uri.joinPath(media, 'threads.svg');
    this.panel = panel;
    this.fill(panel);
    panel.onDidChangeViewState(() => this.handleVisibility(this.isShowing));
    panel.onDidDispose(() => {
      this.panel = undefined;
      this.session.unfollow();
    });
  }

  /** Shows the chat where the editor has room for it: the side bar, the bottom panel, else an editor tab. */
  async show(threadId?: string): Promise<void> {
    const placement = vscode.workspace.getConfiguration('skirnir').get<Placement>('chatPlacement', 'auto');
    const isTab = usesEditorTab(placement);
    this.output.appendLine(`[skirnir] Chat: opening the ${isTab ? 'editor tab' : 'chat view'} (chatPlacement is ${placement}).`);
    if (isTab) {
      this.openInEditor();
    } else {
      await this.showView();
    }
    if (threadId) {
      this.session.show(threadId);
    }
  }

  private async showView(): Promise<void> {
    try {
      await vscode.commands.executeCommand(focusCommand(await this.home));
    } catch (err) {
      this.output.appendLine(`[skirnir] Chat view unavailable, opening an editor tab: ${toError(err).message}`);
      this.openInEditor();
    }
  }

  /** Shows the chat on a new thread, ready to type. */
  async newThread(): Promise<void> {
    await this.show();
    this.session.show(undefined);
  }

  private fill(host: vscode.WebviewView | vscode.WebviewPanel): void {
    const { webview } = host;
    const media = vscode.Uri.joinPath(this.context.extensionUri, 'media');
    webview.options = { enableScripts: true, localResourceRoots: [media] };
    webview.html = chatPage(webview, media);
    webview.onDidReceiveMessage((message: unknown) => void this.receive(pageMessage(message)));
  }

  /** Sends a message to every place the chat is open. */
  private async post(message: unknown): Promise<void> {
    const hosts = [this.view, this.panel].flatMap((host) => (host ? [host] : []));
    await Promise.all(hosts.map((host) => host.webview.postMessage(message)));
  }

  /** From the editor or explorer menu: the selected code, or whole files, for the next message. */
  async add(uri?: vscode.Uri, uris?: readonly vscode.Uri[]): Promise<void> {
    await this.attachments.addFromMenu(uri, uris);
    await this.show();
  }

  /** Asks for a folder and makes it a T3 project, so its threads can be listed and started here. */
  addFolder(): Promise<void> {
    return this.actions.addFolder();
  }

  /** How many agents are working in T3, as far as the thread list shows. */
  workingCount(): number {
    return this.session.connection ? this.session.shell.workingCount() : 0;
  }

  /** Removes the stored sign-in. The access itself is revoked in T3's settings. */
  forget(): Promise<void> {
    return this.connection.forget();
  }

  private get isShowing(): boolean {
    return (this.view?.visible ?? false) || (this.panel?.visible ?? false);
  }

  /** Hidden, only the thread list is followed: enough to tell when an agent is waiting. */
  private handleVisibility(isVisible: boolean): void {
    if (!isVisible) {
      this.session.unfollow();
      return;
    }
    if (!this.session.isFollowing) {
      this.session.follow();
    }
    void this.connection.open();
  }

  private signal(): void {
    this.notices.signal(this.view, this.isShowing, this.session.connection ? this.session.visible() : []);
  }

  /** Messages from the page. Everything is checked against what we hold, not taken on trust. */
  private async receive(message: PageMessage): Promise<void> {
    try {
      await this.handle(message);
    } catch (err) {
      const text = toError(err).message;
      this.output.appendLine(`[skirnir] Chat: ${text}`);
      await this.post({ type: 'problem', text });
      // Redraw, so a picker that couldn't be changed shows what the thread really has.
      this.draw();
    }
  }

  /** Messages about the server, the connection and which thread is shown. */
  private async handle(message: PageMessage): Promise<unknown> {
    switch (message.type) {
      case 'ready':
        this.draw();
        return this.connection.open();
      case 'start':
        await this.server.start();
        return this.connection.open();
      case 'reportProblem':
        return vscode.commands.executeCommand('skirnir.reportProblem');
      case 'retry':
        this.connection.disconnect();
        return this.connection.open();
      case 'connect':
        return this.connection.signIn();
      case 'handOver':
        return vscode.commands.executeCommand('skirnir.stopServer');
      case 'addProject':
        return this.server.addWorkspaceProject();
      case 'select':
        return this.actions.select(message);
      case 'pin':
      case 'unpin':
      case 'archive':
      case 'settle':
      case 'unsettle':
      case 'unsnooze':
        return this.actions.manage(message);
      case 'snooze':
        return this.actions.snooze(message);
      case 'rename':
        return this.actions.rename(message);
      case 'addFolder':
        return this.actions.addFolder();
      case 'fork':
        return this.actions.fork(message);
      default:
        return this.handleAction(message);
    }
  }

  /** Messages that do something in T3. */
  private handleAction(message: PageMessage): unknown {
    switch (message.type) {
      case 'findFiles':
        return this.findFiles(message.text ?? '');
      case 'queueEdit':
      case 'queueRemove':
      case 'queueStart':
      case 'queueResume':
        return this.actions.queue(message);
      case 'openDiff':
        return this.actions.openDiff(message);
      case 'showEarlier':
        return this.session.showEarlier();
      case 'openInT3':
        return this.actions.openInT3();
      case 'send':
        return this.actions.send(message);
      case 'stop':
        return this.actions.stop();
      case 'output':
        return this.actions.fetchOutput(message);
      case 'change':
        return this.actions.change(message);
      case 'decide':
        return this.actions.decide(message);
      case 'answer':
        return this.actions.answer(message);
      default:
        return this.handleAttachment(message);
    }
  }

  /** Messages about what goes along with the next message. */
  private handleAttachment(message: PageMessage): unknown {
    switch (message.type) {
      case 'attachFile':
        return this.actions.attachFile();
      case 'attachSelection':
        return this.attachments.addSelection();
      case 'addImages':
        return this.attachments.addImages(message.images);
      case 'addUris':
        return this.attachments.addDropped(message.uris);
      case 'detach':
        return this.attachments.remove(message.itemId);
      default:
        return undefined;
    }
  }

  /** The files of the folder in use that match what was typed after "@". */
  private async findFiles(query: string): Promise<void> {
    const folder = currentFolder();
    const found = folder ? await workspaceFiles(folder) : [];
    await this.post({ type: 'files', query, files: matchFiles(found, query) });
  }

  /** Sends the page what to show. */
  private draw(): void {
    this.drawing ??= setTimeout(() => {
      this.drawing = undefined;
      if (!this.view && !this.panel) {
        return;
      }
      this.session.dropMissingThread();
      const state = pageState({
        screen: this.session.screen,
        project: this.session.project(),
        shell: this.session.shell,
        thread: this.session.thread,
        threadId: this.session.threadId,
        shown: this.session.shown,
        models: this.session.models,
        tools: this.session.tools,
        branches: this.session.branches,
        savedChoice: this.context.workspaceState.get<Choice>(CHOICE_KEY),
        pending: this.attachments.list,
      });
      void this.post({ type: 'state', state });
    }, DRAW_MS);
  }
}
