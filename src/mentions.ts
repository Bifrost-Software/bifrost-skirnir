// Threads mentioned with "@" in a message. T3 keeps a mention as a context record, and the text points at it with a
// link, as T3's own message box does. No VS Code imports, so it can be tested with plain Node.
import { isRecord } from './guards';

const SCHEME = 't3-context://v1/thread/';
/** T3 takes up to 200 records; a message with more mentions than this is unusual. */
const MOST = 20;

/** What the page remembers of a thread picked from the suggestions. */
export interface MentionRequest {
  readonly threadId: string;
}

export interface ThreadRecord {
  readonly version: 1;
  readonly contextId: string;
  readonly kind: 'thread';
  readonly label: string;
  readonly environmentId: string;
  readonly threadId: string;
  readonly title: string;
}

/** The page's list of picked threads, keeping only entries of the expected kind. */
export function mentionRequests(value: unknown): MentionRequest[] {
  const list = Array.isArray(value) ? value : [];
  return list
    .filter(isRecord)
    .flatMap((m) => (typeof m.threadId === 'string' ? [{ threadId: m.threadId }] : []))
    .slice(0, MOST);
}

/** A title as link text: no brackets or line breaks to end the link early. */
export function linkLabel(title: string): string {
  return title.replace(/[[\]]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200) || 'thread';
}

/**
 * The message with each "@title" of a known, mentioned thread turned into a link to its record, and the records.
 * A mention whose "@title" is no longer in the text is dropped, as is one for a thread that is not known.
 */
export function withThreadMentions(
  text: string,
  requests: readonly MentionRequest[],
  known: ReadonlyMap<string, string>,
  environmentId: string | undefined
): { text: string; records: ThreadRecord[] } {
  const records: ThreadRecord[] = [];
  let result = text;
  for (const { threadId } of requests) {
    const title = known.get(threadId);
    if (!title || !environmentId || records.some((r) => r.threadId === threadId)) {
      continue;
    }
    const at = findMention(result, `@${title}`);
    if (at < 0) {
      continue;
    }
    const label = linkLabel(title);
    const contextId = `thread_${threadId.toLowerCase().replace(/[^a-z0-9_-]/g, '')}`.slice(0, 128);
    result = `${result.slice(0, at)}[${label}](${SCHEME}${contextId})${result.slice(at + title.length + 1)}`;
    records.push({ version: 1, contextId, kind: 'thread', label, environmentId, threadId, title: title.slice(0, 500) });
  }
  return { text: result, records };
}

/** Where "@title" stands in the text as a whole word, or -1. */
function findMention(text: string, mention: string): number {
  let from = 0;
  for (;;) {
    const at = text.indexOf(mention, from);
    if (at < 0) {
      return -1;
    }
    const hasSpaceBefore = at === 0 || /\s/.test(text.charAt(at - 1));
    const hasSpaceAfter = at + mention.length >= text.length || /\s/.test(text.charAt(at + mention.length));
    if (hasSpaceBefore && hasSpaceAfter) {
      return at;
    }
    from = at + 1;
  }
}
