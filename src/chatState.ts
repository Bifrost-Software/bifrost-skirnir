// Builds what the chat page is sent to show. It only reads: nothing here changes the chat.
// No VS Code imports, so it can be run and tested with plain Node.
import { Choice, newThreadChoices, Picker, threadChoices } from './choices';
import { Model, ShellProject, ShellState, ShellThread, ThreadState } from './live';
import { itemForPage, PageItem } from './pageData';

/** Older items are left to T3's own page. */
const SHOWN_ITEMS = 200;

export type Screen =
  | { readonly name: 'stopped' | 'connect' | 'noProject' | 'connecting' }
  | { readonly name: 'error'; readonly message: string }
  | { readonly name: 'chat' };

export interface ChatSource {
  readonly screen: Screen;
  readonly project?: ShellProject;
  readonly shell: ShellState;
  readonly thread: ThreadState;
  readonly threadId?: string;
  readonly models: readonly Model[];
  /** What was last used to start a thread in this folder. */
  readonly savedChoice?: Choice;
  /** What goes with the next message. */
  readonly pending: readonly { readonly id: string; readonly label: string }[];
}

export interface PageThread {
  readonly id: string;
  readonly title: string;
  readonly updatedAt: string;
  readonly isPinned: boolean;
  readonly hasRequest: boolean;
  readonly isWorking: boolean;
}

/** Pinned threads first, each group newest first. */
export function threadsForPage(threads: readonly ShellThread[]): PageThread[] {
  const list = threads.map((t) => ({
    id: t.id,
    title: t.title,
    updatedAt: t.updatedAt,
    isPinned: Boolean(t.pinnedAt),
    hasRequest: t.pendingRuntimeRequest !== null,
    isWorking: t.activeRunId !== null,
  }));
  return [...list.filter((t) => t.isPinned), ...list.filter((t) => !t.isPinned)];
}

export interface PageState {
  readonly screen: Screen;
  readonly threads?: readonly PageThread[];
  readonly threadId?: string;
  readonly picker?: Picker;
  readonly pending?: ChatSource['pending'];
  readonly isLoading?: boolean;
  readonly isWorking?: boolean;
  readonly hasEarlier?: boolean;
  readonly items?: readonly PageItem[];
}

function picker(source: ChatSource, threads: readonly ShellThread[]): Picker | undefined {
  const { threadId, project, shell, models } = source;
  if (!threadId) {
    const recent = project && shell.threadsOf(project.id)[0]?.modelSelection;
    return newThreadChoices(models, source.savedChoice, project, recent);
  }
  // A thread just started may not be listed yet.
  const open = threads.find((t) => t.id === threadId);
  return open && threadChoices(open, models, Boolean(source.thread.activeRunId));
}

export function pageState(source: ChatSource): PageState {
  const { screen, project, shell, thread, threadId } = source;
  if (screen.name !== 'chat') {
    return { screen };
  }
  const threads = project ? shell.threadsOf(project.id) : [];
  const items = threadId ? thread.list() : [];
  return {
    screen,
    threads: threadsForPage(threads),
    threadId,
    picker: picker(source, threads),
    pending: source.pending,
    isLoading: Boolean(threadId) && !thread.isLoaded,
    isWorking: Boolean(threadId && thread.activeRunId),
    hasEarlier: items.length > SHOWN_ITEMS,
    items: items
      .slice(-SHOWN_ITEMS)
      .map((item) => itemForPage(item, Boolean(item.requestId && thread.isPending(item.requestId)))),
  };
}
