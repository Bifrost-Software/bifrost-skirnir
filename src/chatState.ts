// Builds what the chat page is sent to show. It only reads: nothing here changes the chat.
// No VS Code imports, so it can be run and tested with plain Node.
import { Choice, newThreadChoices, Picker, threadChoices } from './choices';
import { Branches } from './where';
import { Model, ProviderTools, QueuedMessage, ShellProject, ShellState, ShellThread, ThreadState } from './live';
import { itemForPage, PageItem } from './pageData';

/** How many of a thread's newest items are shown, and how many more each request for earlier ones adds. */
export const ITEMS_STEP = 200;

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
  /** The "/" commands and "$" skills of each agent, by the id of the agent. */
  readonly tools?: Readonly<Record<string, ProviderTools>>;
  /** What was last used to start a thread in this folder. */
  readonly savedChoice?: Choice;
  /** How many of the thread's newest items to send. */
  readonly shown?: number;
  /** The open folder's branches. */
  readonly branches?: Branches;
  /** What goes with the next message. */
  readonly pending: readonly { readonly id: string; readonly label: string }[];
}

export interface PageThread {
  readonly id: string;
  readonly title: string;
  readonly projectId: string;
  /** The folder it belongs to, by name. */
  readonly folder: string;
  readonly updatedAt: string;
  readonly isPinned: boolean;
  readonly isSettled: boolean;
  /** When it wakes, if it is snoozed now. */
  readonly snoozedUntil: string | null;
  readonly hasRequest: boolean;
  readonly isWorking: boolean;
}

/** How many threads of each other folder are sent: they are redrawn with every change. */
const ELSEWHERE_LIMIT = 100;

/** A folder other than the open one that has threads, as the page's project list shows it. */
export interface PageProject {
  readonly id: string;
  readonly name: string;
}

/** The last part of a folder's path, which is how people call it. */
export function folderName(root: string | undefined): string {
  return root?.split(/[\\/]+/).filter(Boolean).pop() ?? 'Unknown folder';
}

/** The other folders that have threads, by name, with the parent folder added when two share a name. */
export function projectsForPage(threads: readonly ShellThread[], shell: ShellState, openId: string | undefined): PageProject[] {
  const ids = [...new Set(threads.map((t) => t.projectId))].filter((id) => id !== openId && shell.projects.has(id));
  const named = ids.map((id) => ({ id, root: shell.projects.get(id)?.workspaceRoot ?? '' }));
  const countOf = (name: string): number => named.filter((p) => folderName(p.root) === name).length;
  const label = ({ id, root }: { id: string; root: string }): PageProject => {
    const name = folderName(root);
    const parent = root.split(/[\\/]+/).filter(Boolean).slice(-2, -1)[0];
    return { id, name: countOf(name) > 1 && parent ? `${parent}/${name}` : name };
  };
  return named.map(label).sort((a, b) => a.name.localeCompare(b.name));
}

/** Pinned threads first, each group newest first. */
export function threadsForPage(threads: readonly ShellThread[], shell: ShellState, now: number = Date.now()): PageThread[] {
  const list = threads.map((t) => ({
    id: t.id,
    title: t.title,
    projectId: t.projectId,
    folder: folderName(shell.projects.get(t.projectId)?.workspaceRoot),
    updatedAt: t.updatedAt,
    isPinned: Boolean(t.pinnedAt),
    isSettled: Boolean(t.settledAt),
    // A snooze that has run out is over, whether or not T3 has noticed yet.
    snoozedUntil: t.snoozedUntil && Date.parse(t.snoozedUntil) > now ? t.snoozedUntil : null,
    hasRequest: t.pendingRuntimeRequest !== null,
    isWorking: t.activeRunId !== null,
  }));
  return [...list.filter((t) => t.isPinned), ...list.filter((t) => !t.isPinned)];
}

export interface PageState {
  readonly screen: Screen;
  /** This folder's threads. */
  readonly threads?: readonly PageThread[];
  /** Threads of other folders, newest first. */
  readonly elsewhere?: readonly PageThread[];
  /** The other folders that have threads. */
  readonly projects?: readonly PageProject[];
  /** The folder whose threads are "this folder", by name. */
  readonly folder?: string;
  readonly threadId?: string;
  readonly picker?: Picker;
  readonly tools?: Readonly<Record<string, ProviderTools>>;
  readonly pending?: ChatSource['pending'];
  readonly isLoading?: boolean;
  readonly isWorking?: boolean;
  /** How many items before the first one sent are held but not sent. */
  readonly earlier?: number;
  /** Where a new thread can work, when the folder is a repository; nothing once a thread is open. */
  readonly where?: Branches;
  /** Messages waiting for the agent. */
  readonly queue?: readonly QueuedMessage[];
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

/** The threads of other folders, newest first, at most ELSEWHERE_LIMIT of each folder. */
function otherThreads(all: readonly ShellThread[], openId: string | undefined): ShellThread[] {
  const taken = new Map<string, number>();
  return all.filter((t) => {
    const count = (taken.get(t.projectId) ?? 0) + 1;
    taken.set(t.projectId, count);
    return t.projectId !== openId && count <= ELSEWHERE_LIMIT;
  });
}

export function pageState(source: ChatSource): PageState {
  const { screen, project, shell, thread, threadId } = source;
  if (screen.name !== 'chat') {
    return { screen };
  }
  const all = shell.visibleThreads();
  const threads = project ? shell.threadsOf(project.id) : [];
  const items = threadId ? thread.list() : [];
  const shown = Math.max(ITEMS_STEP, source.shown ?? ITEMS_STEP);
  return {
    screen,
    threads: threadsForPage(threads, shell),
    elsewhere: threadsForPage(otherThreads(all, project?.id), shell),
    projects: projectsForPage(all, shell, project?.id),
    folder: project && folderName(project.workspaceRoot),
    threadId,
    // A thread of another folder can be the open one, so its settings come from the whole list.
    picker: picker(source, all),
    tools: source.tools,
    pending: source.pending,
    isLoading: Boolean(threadId) && !thread.isLoaded,
    isWorking: Boolean(threadId && thread.activeRunId),
    earlier: Math.max(0, items.length - shown),
    queue: threadId ? thread.queue() : [],
    where: threadId ? undefined : source.branches,
    items: items
      .slice(-shown)
      .map((item) => itemForPage(item, Boolean(item.requestId && thread.isPending(item.requestId)))),
  };
}
