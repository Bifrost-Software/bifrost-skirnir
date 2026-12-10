// The shapes T3's MCP interface returns for threads, and what is read from them.
// No VS Code imports, so it can be run and tested with plain Node.
import { hasStrings, isArrayOf, isRecord, isString } from './guards';
import { McpClient } from './mcp';

export type Status =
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

export const ACTIVE: readonly Status[] = ['preparing', 'queued', 'starting', 'running', 'waiting'];

export interface Thread {
  readonly threadId: string;
  readonly title: string;
  readonly status: Status;
  readonly model: string;
  readonly link: string;
  readonly updatedAt: string;
  /** What the agent is waiting for, if anything. */
  readonly needs?: 'answer' | 'approval';
}

export interface Project {
  readonly id: string;
  readonly workspaceRoot: string;
  readonly defaultModelSelection: ModelSelection | null;
}

export interface ModelSelection {
  readonly instanceId: string;
  readonly model: string;
}

export interface Question {
  readonly id: string;
  readonly header: string;
  readonly question: string;
  readonly options: readonly { readonly label: string; readonly description: string; readonly value?: string }[];
  readonly multiSelect?: boolean;
  readonly allowCustomAnswer?: boolean;
}

export interface ThreadDetail {
  readonly thread: Thread & { pendingRequestCount: number };
  readonly items: readonly {
    readonly position: number;
    readonly type: string;
    readonly text?: string;
    readonly textTruncated?: boolean;
  }[];
  readonly earlierPosition?: number | null;
}

export interface ProjectPage {
  readonly projects: readonly Project[];
  readonly nextCursor?: unknown;
}

export interface Capabilities {
  readonly providers: readonly {
    readonly providerInstanceId: string;
    readonly displayName: string;
    readonly models: readonly { readonly id: string; readonly label?: string }[];
  }[];
}

function isThread(value: unknown): value is Thread {
  return hasStrings(value, 'threadId', 'title', 'status', 'model', 'updatedAt');
}

export function isThreadList(value: unknown): value is { readonly threads: readonly Thread[] } {
  return isRecord(value) && isArrayOf(value.threads, isThread);
}

export function isRequestList(value: unknown): value is { readonly requestIds: readonly string[] } {
  return isRecord(value) && isArrayOf(value.requestIds, isString);
}

function isOption(value: unknown): value is Question['options'][number] {
  return hasStrings(value, 'label');
}

function isQuestion(value: unknown): value is Question {
  return isRecord(value) && hasStrings(value, 'id', 'question') && isArrayOf(value.options, isOption);
}

export function isQuestionList(value: unknown): value is { readonly questions: readonly Question[] } {
  return isRecord(value) && isArrayOf(value.questions, isQuestion);
}

function isEntry(value: unknown): value is ThreadDetail['items'][number] {
  return isRecord(value) && typeof value.type === 'string' && typeof value.position === 'number';
}

export function isThreadDetail(value: unknown): value is ThreadDetail {
  return isRecord(value) && isThread(value.thread) && isArrayOf(value.items, isEntry);
}

function isProject(value: unknown): value is Project {
  return hasStrings(value, 'id', 'workspaceRoot');
}

export function isProjectPage(value: unknown): value is ProjectPage {
  return isRecord(value) && isArrayOf(value.projects, isProject);
}

function isModel(value: unknown): value is { id: string } {
  return hasStrings(value, 'id');
}

function isProvider(value: unknown): value is Capabilities['providers'][number] {
  return isRecord(value) && hasStrings(value, 'providerInstanceId') && isArrayOf(value.models, isModel);
}

export function isCapabilities(value: unknown): value is Capabilities {
  return isRecord(value) && isArrayOf(value.providers, isProvider);
}

/** Whether a question can still be open: not after a run was stopped or failed. */
export function canBeWaiting(status: Status): boolean {
  return ACTIVE.includes(status) || status === 'completed' || status === 'idle';
}

export async function openQuestions(client: McpClient, threadId: string): Promise<Question[]> {
  const { requestIds } = await client.read('t3_pending_request', isRequestList, { action: 'list', threadId });
  const requests = await Promise.all(
    requestIds.map((requestId) =>
      client.read('t3_pending_request', isQuestionList, { action: 'read', threadId, requestId })
    )
  );
  return requests.flatMap((request) => request.questions);
}

/** One open question as Markdown. */
export function describe(question: Question): string {
  const options = question.options.map((o) =>
    o.description && o.description !== o.label ? `- ${o.label}: ${o.description}` : `- ${o.label}`
  );
  return [`## Waiting for your answer`, question.question, options.join('\n')].filter(Boolean).join('\n\n');
}
