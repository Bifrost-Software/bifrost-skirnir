// What the chat knows right now: the connection, the lists, the open thread and the models.
import * as vscode from 'vscode';
import { ITEMS_STEP, Screen } from './chatState';
import { currentFolder } from './folder';
import { LiveConnection, Model, ProviderTools, ShellProject, ShellState, ShellThread, ThreadState } from './live';
import { samePath } from './t3env';
import { Branches, branchesFrom } from './where';

export class ChatSession {
  connection?: LiveConnection;
  shell = new ShellState();
  thread = new ThreadState();
  threadId?: string;
  /** How many of the open thread's newest items are shown. */
  shown = ITEMS_STEP;
  models: readonly Model[] = [];
  tools: Readonly<Record<string, ProviderTools>> = {};
  /** The open folder's branches, for starting a thread in a worktree. */
  branches?: Branches;
  screen: Screen = { name: 'connecting' };
  /** A thread just started here, which the list may not show yet. */
  private launched?: string;
  private leaveThread?: () => void;

  constructor(
    private readonly output: vscode.OutputChannel,
    /** Called whenever what the page shows may have changed. */
    readonly draw: () => void
  ) {}

  project(): ShellProject | undefined {
    const folder = currentFolder();
    return folder ? [...this.shell.projects.values()].find((p) => samePath(p.workspaceRoot, folder)) : undefined;
  }

  /** The open folder's threads, newest first. */
  threads(): readonly ShellThread[] {
    const project = this.project();
    return project ? this.shell.threadsOf(project.id) : [];
  }

  /** The threads of every folder, as the thread list may offer them. */
  visible(): readonly ShellThread[] {
    return this.shell.visibleThreads();
  }

  become(screen: Screen): void {
    this.screen = screen;
    this.draw();
  }

  fail(error: Error): void {
    this.output.appendLine(`[skirnir] Chat: ${error.message}`);
    this.become({ name: 'error', message: error.message });
  }

  /** Reads the open folder's branches from T3. A folder that is no repository has none. */
  async loadBranches(): Promise<void> {
    const folder = currentFolder();
    const { connection } = this;
    try {
      this.branches = folder && connection ? branchesFrom(await connection.call('vcs.listRefs', { cwd: folder })) : undefined;
    } catch (err) {
      this.branches = undefined;
      this.output.appendLine(`[skirnir] Chat: couldn't list branches: ${err instanceof Error ? err.message : String(err)}`);
    }
    this.draw();
  }

  /** Switches the open thread. */
  show(threadId: string | undefined): void {
    if (threadId === this.threadId) {
      return;
    }
    this.unfollow();
    this.threadId = threadId;
    this.shown = ITEMS_STEP;
    this.thread = new ThreadState();
    this.follow();
    this.draw();
  }

  /** Shows another step of the open thread's earlier items. */
  showEarlier(): void {
    this.shown += ITEMS_STEP;
    this.draw();
  }

  showLaunched(threadId: string): void {
    this.launched = threadId;
    this.show(threadId);
  }

  /** Streams the open thread, if there is one and a connection to ask. */
  follow(): void {
    const { threadId } = this;
    if (!threadId) {
      return;
    }
    this.leaveThread = this.connection?.subscribe(
      'orchestration.subscribeThread',
      { threadId },
      (value) => {
        this.thread.apply(value);
        this.draw();
      },
      (error) => this.fail(error)
    );
  }

  get isFollowing(): boolean {
    return this.leaveThread !== undefined;
  }

  unfollow(): void {
    this.leaveThread?.();
    this.leaveThread = undefined;
  }

  /** Drops the connection, and with it the thread's stream. Returns it, to be closed. */
  release(): LiveConnection | undefined {
    const { connection } = this;
    this.connection = undefined;
    this.leaveThread = undefined;
    return connection;
  }

  /** Lets go of a thread that was deleted or archived elsewhere. */
  dropMissingThread(): void {
    if (this.screen.name !== 'chat') {
      return;
    }
    const isListed = (id: string | undefined) => this.visible().some((t) => t.id === id);
    if (isListed(this.launched)) {
      this.launched = undefined;
    }
    if (this.threadId && this.threadId !== this.launched && !isListed(this.threadId)) {
      this.unfollow();
      this.threadId = undefined;
    }
  }
}
