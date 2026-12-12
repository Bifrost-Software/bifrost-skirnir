// The connection T3's own app uses: a WebSocket that pushes changes as they happen. It isn't
// documented and can change with any T3 update, so everything that depends on it is in this file.
// No VS Code imports, so it can be run and tested with plain Node.
import { randomUUID } from 'crypto';
import { hasStrings, isArrayOf, isRecord, listOf, parseJson, record, text as textOf } from './guards';
import { SignInRequired, Token } from './mcp';

/** All the chat needs: read threads, and send, stop and answer in them. */
export const SCOPES = 'orchestration:read orchestration:operate';
/** T3 refuses the socket when this doesn't match its own number. */
const PROTOCOL = '2';
const PING_MS = 10_000;
const CALL_TIMEOUT_MS = 30_000;
/** T3's own limits for one message. */
export const MAX_ATTACHMENTS = 100;
export const MAX_FILE_BYTES = 50 * 1024 * 1024;
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const IMAGE_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
};
const FILE_TYPES: Record<string, string> = { pdf: 'application/pdf', json: 'application/json', zip: 'application/zip' };
const ACTIVE_RUN = ['preparing', 'queued', 'starting', 'running', 'waiting'];

/** Trades a one-time pairing code for a token limited to SCOPES. */
export async function exchangePairing(base: string, credential: string, label: string): Promise<Token> {
  const response = await fetch(new URL('/oauth/token', base), {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
      subject_token: credential,
      subject_token_type: 'urn:t3:params:oauth:token-type:environment-bootstrap',
      requested_token_type: 'urn:ietf:params:oauth:token-type:access_token',
      scope: SCOPES,
      client_label: label,
      client_device_type: 'desktop',
    }),
    signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
  });
  const body = record(await response.json().catch(() => ({})));
  const accessToken = textOf(body.access_token);
  if (!response.ok || !accessToken) {
    throw new Error(`T3 didn't accept the pairing code (HTTP ${response.status}).`);
  }
  const seconds = typeof body.expires_in === 'number' ? body.expires_in : 3600;
  return { accessToken, expiresAt: Date.now() + seconds * 1000 };
}

export interface Attachment {
  readonly type: 'image' | 'file';
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
}

/** Whether T3 treats a file as an image, and the type to declare for it. */
export function describeFile(name: string): { type: 'image' | 'file'; mimeType: string } {
  const extension = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
  const image = IMAGE_TYPES[extension];
  return image
    ? { type: 'image', mimeType: image }
    : { type: 'file', mimeType: FILE_TYPES[extension] ?? 'text/plain' };
}

interface Waiting {
  resolve(value: unknown): void;
  reject(error: Error): void;
  onValue?(value: unknown): void;
}

/** One open socket. When it closes, open another and subscribe again. */
export class LiveConnection {
  private readonly waiting = new Map<string, Waiting>();
  private nextId = 0;
  private readonly ping: NodeJS.Timeout;
  private isClosed = false;

  private constructor(
    private readonly socket: WebSocket,
    private readonly base: string,
    onClose: () => void
  ) {
    socket.onmessage = (event) => this.receive(String(event.data));
    socket.onclose = () => {
      this.isClosed = true;
      clearInterval(this.ping);
      // Streams end quietly with the socket; onClose covers them. A pending request failed.
      for (const call of this.waiting.values()) {
        if (!call.onValue) {
          call.reject(new Error('The connection to T3 closed.'));
        }
      }
      this.waiting.clear();
      onClose();
    };
    this.ping = setInterval(() => this.send({ _tag: 'Ping' }), PING_MS);
  }

  static async open(base: string, accessToken: string, onClose: () => void): Promise<LiveConnection> {
    // The socket can't carry the token itself, so T3 issues a short-lived ticket for it.
    const response = await fetch(new URL('/api/auth/websocket-ticket', base), {
      method: 'POST',
      headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
    });
    if (response.status === 401 || response.status === 403) {
      throw new SignInRequired();
    }
    const ticket = textOf(record(await response.json().catch(() => ({}))).ticket);
    if (!ticket) {
      throw new Error(`T3 didn't open a live connection (HTTP ${response.status}).`);
    }
    const url = new URL('/ws', base);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.search = new URLSearchParams({ orchestrationProtocol: PROTOCOL, wsTicket: ticket }).toString();
    const socket = new WebSocket(url);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('T3 did not answer in time.')), CALL_TIMEOUT_MS);
      socket.onopen = () => {
        clearTimeout(timer);
        resolve();
      };
      socket.onerror = () => {
        clearTimeout(timer);
        reject(new Error("T3 refused the live connection. This version of T3 may not match Skírnir's chat."));
      };
    });
    return new LiveConnection(socket, base, onClose);
  }

  /** Runs one request and returns its result. */
  call(tag: string, payload: object): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('T3 did not answer in time.')), CALL_TIMEOUT_MS);
      this.request(tag, payload, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
    });
  }

  /** Follows a stream until the returned function is called. */
  subscribe(tag: string, payload: object, onValue: (value: unknown) => void, onError: (error: Error) => void): () => void {
    const id = this.request(tag, payload, { resolve: () => undefined, reject: onError, onValue });
    return () => {
      if (this.waiting.delete(id)) {
        this.send({ _tag: 'Interrupt', requestId: id, interruptors: [] });
      }
    };
  }

  /** Sends one orchestration command, such as a message or an approval. */
  command(command: { type: string; threadId: string } & Record<string, unknown>): Promise<unknown> {
    return this.call('orchestration.dispatchCommand', { commandId: randomUUID(), ...command });
  }

  /** Stores a file in T3, and returns how a message refers to it. */
  async upload(name: string, bytes: Uint8Array): Promise<Attachment> {
    const described = { ...describeFile(name), name: name.slice(-255), sizeBytes: bytes.byteLength };
    const target = await this.call('attachments.createUploadUrl', described);
    if (!hasStrings(target, 'attachmentId', 'relativeUrl')) {
      throw new Error(`T3 didn't say where to put ${name}.`);
    }
    const { attachmentId, relativeUrl } = target;
    const response = await fetch(new URL(relativeUrl, this.base), {
      method: 'POST',
      headers: { 'content-type': described.mimeType },
      body: bytes,
      signal: AbortSignal.timeout(5 * 60_000),
    });
    if (!response.ok) {
      throw new Error(`T3 didn't take ${name} (HTTP ${response.status}).`);
    }
    return { ...described, id: attachmentId };
  }

  close(): void {
    this.socket.close();
  }

  private request(tag: string, payload: object, waiting: Waiting): string {
    const id = String(++this.nextId);
    if (this.isClosed) {
      waiting.reject(new Error('The connection to T3 closed.'));
      return id;
    }
    this.waiting.set(id, waiting);
    this.send({ _tag: 'Request', id, tag, payload, headers: [] });
    return id;
  }

  private send(message: object): void {
    if (this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(message));
    }
  }

  private receive(data: string): void {
    const parsed = parseJson(data);
    const messages: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
    for (const message of messages.map(record)) {
      const requestId = textOf(message.requestId);
      const call = this.waiting.get(requestId ?? '');
      if (message._tag === 'Ping') {
        this.send({ _tag: 'Pong' });
      } else if (message._tag === 'Chunk') {
        // T3 holds back the next chunk until this one is acknowledged.
        this.send({ _tag: 'Ack', requestId });
        const values: unknown[] = Array.isArray(message.values) ? message.values : [];
        values.forEach((value) => call?.onValue?.(value));
      } else if (message._tag === 'Exit') {
        this.waiting.delete(requestId ?? '');
        const exit = record(message.exit);
        if (exit._tag === 'Success') {
          call?.resolve(exit.value);
        } else {
          call?.reject(new Error(failure(exit.cause)));
        }
      }
    }
  }
}

/** The readable part of a failed request. */
function failure(cause: unknown): string {
  const found = /"message":("(?:[^"\\]|\\.)*")/.exec(JSON.stringify(cause) ?? '');
  return (found && textOf(parseJson(found[1]))) ?? 'T3 refused the request.';
}

export interface ModelSelection {
  readonly instanceId: string;
  readonly model: string;
  readonly options?: readonly OptionValue[];
}

export interface OptionValue {
  readonly id: string;
  readonly value: string | boolean;
}

/** A setting a model offers, such as reasoning effort or fast mode. */
export interface OptionDescriptor {
  readonly id: string;
  readonly label: string;
  readonly type: 'select' | 'boolean';
  readonly options?: readonly { id: string; label: string; isDefault?: boolean }[];
  readonly currentValue?: string | boolean;
  /** Values the agent only hears about when the message says so. */
  readonly promptInjectedValues?: readonly string[];
}

export interface Model extends ModelSelection {
  readonly name: string;
  readonly provider: string;
  readonly isDefault: boolean;
  /** Whether the agent has a Plan mode: T3 only shows its Plan/Build switch then. */
  readonly canPlan: boolean;
  readonly settings: readonly OptionDescriptor[];
}

/** Each setting's value for a selection: chosen, else the model's default. '' means unset. */
export function optionValues(settings: readonly OptionDescriptor[], chosen?: readonly OptionValue[]): Record<string, string | boolean> {
  return Object.fromEntries(
    settings.map((setting) => {
      const value = chosen?.find((o) => o.id === setting.id)?.value;
      const standard =
        setting.currentValue ??
        (setting.type === 'boolean' ? false : (setting.options?.find((o) => o.isDefault)?.id ?? ''));
      return [setting.id, value ?? standard];
    })
  );
}

/** The values that fit these settings, as T3 wants them. Anything else is dropped. */
export function optionList(settings: readonly OptionDescriptor[], values: unknown): OptionValue[] {
  const given = record(values);
  return settings.flatMap(({ id, type, options }): OptionValue[] => {
    const value = given[id];
    if (type === 'boolean') {
      return typeof value === 'boolean' ? [{ id, value }] : [];
    }
    return typeof value === 'string' && options?.some((o) => o.id === value) ? [{ id, value }] : [];
  });
}

/** The message text, with the word some options need in it. */
export function withPromptOptions(text: string, settings: readonly OptionDescriptor[], chosen?: readonly OptionValue[]): string {
  const isAsked = settings.some((s) =>
    chosen?.some((o) => o.id === s.id && o.value === 'ultrathink' && s.promptInjectedValues?.includes('ultrathink'))
  );
  return isAsked && !/^ultrathink:/i.test(text) ? `Ultrathink:\n${text}` : text;
}

/** How much a thread may do without asking, in T3's words. The first is the most cautious. */
export const ACCESS = [
  { value: 'approval-required', label: 'Supervised' },
  { value: 'auto-accept-edits', label: 'Auto-accept edits' },
  { value: 'auto', label: 'Auto' },
  { value: 'full-access', label: 'Full access' },
];

/** How an agent works on a thread: Build does the work, Plan only proposes a plan to approve first. */
export const MODES = [
  { value: 'default', label: 'Build' },
  { value: 'plan', label: 'Plan' },
];

/** The agents T3 can use right now, from `server.getConfig`. */
function usableProviders(config: unknown): Readonly<Record<string, unknown>>[] {
  return listOf(record(config).providers, isRecord).filter(
    (p) => p.enabled !== false && p.installed !== false && record(p.auth).status !== 'unauthenticated'
  );
}

/** The models of the agents T3 can use right now, from `server.getConfig`. */
export function modelsFrom(config: unknown): Model[] {
  // T3 may list settings shared by several models once, in these profiles.
  const profiles = record(record(config).modelCapabilityProfiles);
  return usableProviders(config).flatMap((p) => providerModels(p, profiles));
}

/** A "/" command an agent offers, such as /compact. */
export interface SlashCommand {
  readonly name: string;
  readonly description?: string;
  /** What to type after the command. */
  readonly hint?: string;
}

/** A skill an agent can be told to use with "$". */
export interface Skill {
  readonly name: string;
  readonly label: string;
  readonly description?: string;
}

export interface ProviderTools {
  readonly commands: readonly SlashCommand[];
  readonly skills: readonly Skill[];
}

function commandOf(value: Readonly<Record<string, unknown>>): SlashCommand[] {
  const name = textOf(value.name)?.trim();
  return name ? [{ name, description: textOf(value.description), hint: textOf(record(value.input).hint) }] : [];
}

function skillOf(value: Readonly<Record<string, unknown>>): Skill[] {
  const name = textOf(value.name)?.trim();
  if (!name || value.enabled === false) {
    return [];
  }
  const description = textOf(value.shortDescription) ?? textOf(value.description);
  return [{ name, label: textOf(value.displayName) ?? name, description }];
}

/** The "/" commands and "$" skills of each agent, by the id of the agent. Agents with neither are left out. */
export function toolsFrom(config: unknown): Record<string, ProviderTools> {
  const found: Record<string, ProviderTools> = {};
  for (const provider of usableProviders(config)) {
    const id = textOf(provider.instanceId);
    const commands = listOf(provider.slashCommands, isRecord).flatMap(commandOf);
    const skills = listOf(provider.skills, isRecord).flatMap(skillOf);
    if (id && (commands.length || skills.length)) {
      found[id] = { commands, skills };
    }
  }
  return found;
}

function providerModels(provider: Readonly<Record<string, unknown>>, profiles: Readonly<Record<string, unknown>>): Model[] {
  const instanceId = textOf(provider.instanceId);
  if (!instanceId) {
    return [];
  }
  return listOf(provider.models, isRecord).flatMap((model) => {
    const slug = textOf(model.slug);
    if (!slug) {
      return [];
    }
    const { optionDescriptors, optionProfileId } = record(model.capabilities);
    return [
      {
        instanceId,
        model: slug,
        name: textOf(model.name) ?? slug,
        provider: textOf(provider.displayName) ?? instanceId,
        isDefault: Boolean(model.isDefault),
        canPlan: provider.showInteractionModeToggle === true,
        settings: listOf(optionDescriptors ?? profiles[textOf(optionProfileId) ?? ''], isOptionDescriptor),
      },
    ];
  });
}

function isChoice(value: unknown): value is { id: string; label: string; isDefault?: boolean } {
  return hasStrings(value, 'id', 'label');
}

function isOptionDescriptor(value: unknown): value is OptionDescriptor {
  return (
    isRecord(value) &&
    hasStrings(value, 'id', 'label') &&
    (value.type === 'boolean' || value.type === 'select') &&
    (value.options === undefined || isArrayOf(value.options, isChoice))
  );
}

export interface ShellThread {
  readonly modelSelection?: ModelSelection;
  readonly runtimeMode?: string;
  /** 'default' (Build) or 'plan'. */
  readonly interactionMode?: string;
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
  readonly updatedAt: string;
  readonly archivedAt: string | null;
  /** When it was pinned in T3; pinned threads stay at the top. */
  readonly pinnedAt?: string | null;
  /** When it was settled: put away as finished, until something new happens in it. */
  readonly settledAt?: string | null;
  /** Until when it is hidden from the active list. */
  readonly snoozedUntil?: string | null;
  readonly deletedAt?: string | null;
  readonly lineage?: { relationshipToParent: string | null };
  readonly activeRunId: string | null;
  readonly pendingRuntimeRequest: { kind: string; createdAt: string } | null;
}

export interface ShellProject {
  readonly id: string;
  readonly workspaceRoot: string;
  readonly defaultModelSelection?: ModelSelection | null;
}

function isShellThread(value: unknown): value is ShellThread {
  return hasStrings(value, 'id', 'projectId', 'title', 'updatedAt');
}

function isShellProject(value: unknown): value is ShellProject {
  return hasStrings(value, 'id', 'workspaceRoot');
}

/** The thread and project lists, kept current from `orchestration.subscribeShell`. */
export class ShellState {
  readonly projects = new Map<string, ShellProject>();
  readonly threads = new Map<string, ShellThread>();

  apply(value: unknown): void {
    const item = record(value);
    const projectId = textOf(item.projectId);
    const threadId = textOf(item.threadId);
    if (item.kind === 'snapshot' && isRecord(item.snapshot)) {
      // A follow-up that only fills in project details carries no threads.
      if (!item.resolvedRepositoryIdentityRoots) {
        this.projects.clear();
        this.threads.clear();
        listOf(item.snapshot.threads, isShellThread).forEach((t) => this.threads.set(t.id, t));
      }
      listOf(item.snapshot.projects, isShellProject).forEach((p) => this.projects.set(p.id, p));
    } else if (item.kind === 'project.updated' && isShellProject(item.project)) {
      this.projects.set(item.project.id, item.project);
    } else if (item.kind === 'project.removed' && projectId) {
      this.projects.delete(projectId);
    } else if (item.kind === 'thread.updated' && isShellThread(item.thread)) {
      if (item.location === 'archive') {
        this.threads.delete(item.thread.id);
      } else {
        this.threads.set(item.thread.id, item.thread);
      }
    } else if (item.kind === 'thread.removed' && threadId) {
      this.threads.delete(threadId);
    }
  }

  /** How many threads have an agent working, in every project: T3 has one server for all of them. */
  workingCount(): number {
    return [...this.threads.values()].filter((t) => t.activeRunId !== null && !t.archivedAt && !t.deletedAt).length;
  }

  /** Every thread worth listing, in any project, newest first. */
  visibleThreads(): ShellThread[] {
    return [...this.threads.values()]
      .filter((t) => !t.archivedAt && !t.deletedAt)
      .filter((t) => t.lineage?.relationshipToParent !== 'subagent')
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  /** A project's own threads, newest first. */
  threadsOf(projectId: string): ShellThread[] {
    return this.visibleThreads().filter((t) => t.projectId === projectId);
  }
}

export interface Item {
  readonly id: string;
  readonly type: string;
  readonly ordinal: number;
  readonly status: string;
  readonly runId: string | null;
  readonly title?: string | null;
  readonly text?: string;
  /** command_execution: the command. dynamic_tool: its arguments. */
  readonly input?: unknown;
  readonly output?: unknown;
  /** T3 leaves output out of the stream; ask for the item to get it. */
  readonly outputOmitted?: boolean;
  readonly fileName?: string;
  /** file_change: the change as a unified diff, or the text before and after, when T3 sends them. */
  readonly diffStr?: string;
  readonly oldStr?: string;
  readonly newStr?: string;
  readonly additions?: number;
  readonly deletions?: number;
  readonly message?: string;
  readonly toolName?: string | null;
  readonly markdown?: string;
  readonly steps?: readonly unknown[];
  readonly requestId?: string;
  readonly requestKind?: string;
  readonly prompt?: string;
  readonly reason?: string;
  /** approval_request: the answers T3 offers, when it names them. */
  readonly options?: unknown;
  readonly questions?: readonly Question[];
  /** Set once a question is answered, keyed by question id. */
  readonly questionAnswer?: { answers: Record<string, unknown> };
  /** 'message' when the agent keeps working while its question waits. */
  readonly responseMode?: string;
  readonly attachments?: readonly { name: string }[];
}

export interface Question {
  readonly id: string;
  readonly header?: string;
  readonly question: string;
  readonly options?: readonly { label: string; description?: string; value?: string }[];
  readonly multiSelect?: boolean;
  /** Free text is allowed unless this is false. */
  readonly allowCustomAnswer?: boolean;
  readonly initialAnswer?: string;
  readonly required?: boolean;
}

interface Run {
  readonly id: string;
  readonly ordinal: number;
  readonly status: string;
  readonly userMessageId?: string;
  readonly queuePosition?: number | null;
  /** A queued run T3 will not start by itself, as after Stop. */
  readonly queueHeld?: boolean;
}

/** A message sent while the agent works, waiting for its turn. */
export interface QueuedMessage {
  readonly runId: string;
  readonly text: string;
  readonly isHeld: boolean;
}

function isItem(value: unknown): value is Item {
  return isRecord(value) && hasStrings(value, 'id', 'type', 'status') && typeof value.ordinal === 'number';
}

function isRun(value: unknown): value is Run {
  return isRecord(value) && hasStrings(value, 'id', 'status') && typeof value.ordinal === 'number';
}

function isRequest(value: unknown): value is { id: string; status: string } {
  return hasStrings(value, 'id', 'status');
}

/** One open thread, kept current from `orchestration.subscribeThread`. */
export class ThreadState {
  private readonly items = new Map<string, Item>();
  private readonly runs = new Map<string, Run>();
  private readonly requests = new Map<string, string>();
  private readonly outputs = new Map<string, unknown>();
  private readonly messages = new Map<string, string>();
  isLoaded = false;

  apply(value: unknown): void {
    const update = record(value);
    if (update.kind === 'snapshot' && isRecord(update.projection)) {
      this.load(update.projection);
      return;
    }
    const { type, payload } = record(update.kind === 'event' ? update.event : undefined);
    if (type === 'turn-item.updated' && isItem(payload)) {
      this.items.set(payload.id, payload);
    } else if ((type === 'run.created' || type === 'run.updated') && isRun(payload)) {
      this.runs.set(payload.id, payload);
    } else if (type === 'message.updated' && hasStrings(payload, 'id', 'text')) {
      this.messages.set(payload.id, payload.text);
    } else if (type === 'runtime-request.updated' && isRequest(payload)) {
      this.requests.set(payload.id, payload.status);
    }
  }

  private load(projection: Readonly<Record<string, unknown>>): void {
    this.items.clear();
    this.runs.clear();
    this.requests.clear();
    this.messages.clear();
    const { visibleTurnItems, turnItems, runs, runtimeRequests, messages } = projection;
    for (const m of Array.isArray(messages) ? messages : []) {
      if (hasStrings(m, 'id', 'text')) {
        this.messages.set(m.id, m.text);
      }
    }
    const items: unknown = Array.isArray(visibleTurnItems) ? visibleTurnItems.map((v) => record(v).item) : turnItems;
    listOf(items, isItem).forEach((i) => this.items.set(i.id, i));
    listOf(runs, isRun).forEach((r) => this.runs.set(r.id, r));
    listOf(runtimeRequests, isRequest).forEach((r) => this.requests.set(r.id, r.status));
    this.isLoaded = true;
  }

  /** Keeps an output fetched on request, which later updates of the item don't repeat. */
  keepOutput(itemId: string, output: unknown): void {
    this.outputs.set(itemId, output);
  }

  /** The messages waiting for their turn, in the order T3 will send them. */
  queue(): QueuedMessage[] {
    return [...this.runs.values()]
      .filter((r) => r.status === 'queued')
      .sort((a, b) => (a.queuePosition ?? a.ordinal) - (b.queuePosition ?? b.ordinal) || a.ordinal - b.ordinal)
      .map((r) => ({ runId: r.id, text: this.messages.get(r.userMessageId ?? '') ?? '', isHeld: r.queueHeld === true }));
  }

  /** What to show, oldest first. Rolled back turns are left out, and queued messages are shown as the queue. */
  list(): Item[] {
    return [...this.items.values()]
      .filter((i) => {
        const status = this.runs.get(i.runId ?? '')?.status;
        return status !== 'rolled_back' && !(status === 'queued' && i.type === 'user_message');
      })
      .map((i) => (this.outputs.has(i.id) ? { ...i, output: this.outputs.get(i.id), outputOmitted: false } : i))
      .sort((a, b) => a.ordinal - b.ordinal);
  }

  /** The run that Stop should interrupt: the working one, ahead of any queued behind it. */
  get activeRunId(): string | undefined {
    const active = [...this.runs.values()].filter((r) => ACTIVE_RUN.includes(r.status));
    active.sort((a, b) => Number(a.status === 'queued') - Number(b.status === 'queued') || a.ordinal - b.ordinal);
    return active[0]?.id;
  }

  /** Whether T3 is still waiting for an answer to this request. */
  isPending(requestId: string): boolean {
    return this.requests.get(requestId) === 'pending';
  }
}
