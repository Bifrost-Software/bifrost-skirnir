// What passes between the extension and the chat page.
// No VS Code imports, so it can be run and tested with plain Node.
import { hasStrings, listOf, record, text as textOf } from './guards';
import { Item, Question } from './live';

const SHOWN_CHARS = 20_000;

/** The answers T3 accepts to an approval request. */
const DECISIONS = ['accept', 'acceptForSession', 'acceptAlways', 'decline', 'cancel'];

export interface ApprovalChoice {
  readonly decision: string;
  readonly label: string;
  /** Something T3 wants known before this is chosen. */
  readonly warning?: string;
}

/** What T3's own page offers when a request names no choices, less its Cancel: the chat has Stop. */
const USUAL_CHOICES: readonly ApprovalChoice[] = [
  { decision: 'decline', label: 'Deny' },
  { decision: 'acceptForSession', label: 'Allow this session' },
  { decision: 'accept', label: 'Approve' },
];

function isChoice(value: unknown): value is ApprovalChoice {
  return hasStrings(value, 'decision', 'label') && DECISIONS.includes(value.decision);
}

/** The choices for an approval request, with approving once last, where the main button goes. */
export function approvalChoices(item: Item): readonly ApprovalChoice[] {
  if (!Array.isArray(item.options)) {
    return USUAL_CHOICES;
  }
  const offered = listOf(item.options, isChoice).map(({ decision, label, warning }) => ({
    decision,
    label,
    warning: textOf(warning),
  }));
  // A list with nothing usable in it still has to leave a way out, and never a way to approve.
  const choices = offered.length ? offered : USUAL_CHOICES.slice(0, 1);
  return [...choices].sort((a, b) => Number(a.decision === 'accept') - Number(b.decision === 'accept'));
}

export interface PageMessage {
  readonly type: string;
  readonly threadId?: string;
  readonly requestId?: string;
  readonly itemId?: string;
  readonly text?: string;
  readonly decision?: string;
  readonly model?: string;
  readonly access?: string;
  /** 'default' (Build) or 'plan'. */
  readonly mode?: string;
  /** For a message sent while the agent works: 'steer' to add it to the running turn, else it is queued. */
  readonly delivery?: string;
  /** Threads picked with "@" in the message. */
  readonly mentions?: unknown;
  /** For a new thread: 'folder', or 'worktree:<branch>' for a worktree made from that branch. */
  readonly where?: string;
  readonly answers?: unknown;
  readonly options?: unknown;
  readonly images?: unknown;
  readonly uris?: unknown;
}

/** What the chat page sent, keeping only fields of the expected kind. */
export function pageMessage(value: unknown): PageMessage {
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
    mode: textOf(message.mode),
    delivery: textOf(message.delivery),
    mentions: message.mentions,
    where: textOf(message.where),
    answers: message.answers,
    options: message.options,
    images: message.images,
    uris: message.uris,
  };
}

/** The page's answers to these questions: text, or a list for multiple choice. */
export function answersFor(questions: readonly Question[], given: unknown): Record<string, string | string[]> {
  const answers: Record<string, string | string[]> = {};
  for (const question of questions) {
    const value = record(given)[question.id];
    const texts = (Array.isArray(value) ? value : [value]).filter(
      (v): v is string => typeof v === 'string' && v.trim() !== ''
    );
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

function cut(value: unknown): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return text.length > SHOWN_CHARS ? `${text.slice(0, SHOWN_CHARS)}\n… (cut off; open in T3 for the rest)` : text;
}

/** An item as the page gets it: some parts of T3's item as they are, long ones as cut text. */
export type PageItem = Pick<
  Item,
  | 'id'
  | 'type'
  | 'status'
  | 'outputOmitted'
  | 'fileName'
  | 'additions'
  | 'deletions'
  | 'questions'
  | 'requestId'
  | 'requestKind'
  | 'prompt'
  | 'reason'
> & {
  readonly title?: string;
  readonly text?: string;
  readonly input?: string;
  readonly output?: string;
  readonly note?: string;
  readonly toolName?: string;
  readonly steps?: string;
  readonly answers?: NonNullable<Item['questionAnswer']>['answers'];
  readonly files?: readonly string[];
  readonly choices?: readonly ApprovalChoice[];
  readonly isPending: boolean;
};

/**
 * The parts of an item the page draws, cut to size. What is being approved is never cut.
 * `isRequestOpen` says whether T3 still lists the item's request as waiting.
 */
export function itemForPage(item: Item, isRequestOpen: boolean): PageItem {
  // T3 can go on listing a request as waiting after its run was stopped.
  // A question the agent doesn't wait on can still be answered after its item is complete.
  const closed = item.responseMode === 'message' ? ['cancelled', 'failed'] : ['completed', 'cancelled', 'failed'];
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
    choices: item.type === 'approval_request' ? approvalChoices(item) : undefined,
    isPending: isRequestOpen && !closed.includes(item.status),
  };
}
