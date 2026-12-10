// Tells when a thread is waiting for you: a count on the tab, and a message while it is hidden.
import * as vscode from 'vscode';
import { ShellThread } from './live';

export class WaitingNotices {
  /** Waiting requests already signalled, so each is announced once. */
  private readonly noticed = new Set<string>();

  constructor(private readonly handleOpen: (threadId: string) => void) {}

  signal(view: vscode.WebviewView | undefined, threads: readonly ShellThread[]): void {
    const waiting = threads.filter((t) => t.pendingRuntimeRequest);
    if (view) {
      view.badge = waiting.length
        ? { value: waiting.length, tooltip: `${waiting.length} T3 thread(s) waiting for you` }
        : undefined;
    }
    for (const thread of waiting) {
      const key = `${thread.id} ${thread.pendingRuntimeRequest?.createdAt}`;
      if (!this.noticed.has(key)) {
        this.noticed.add(key);
        if (!view?.visible) {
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
      this.handleOpen(thread.id);
    }
  }
}
