// What the chat page asks to have done in T3. Each request is checked against what we hold.
import * as vscode from 'vscode';
import { randomUUID } from 'crypto';
import { Attachments } from './attachments';
import { openT3 } from './browser';
import { ChatSession } from './chatSession';
import { CHOICE_KEY, modelKey, selectionFor } from './choices';
import { openChange } from './diffView';
import { dispatchModeFor } from './dispatch';
import { mentionRequests, ThreadRecord, withThreadMentions } from './mentions';
import { strategyFor } from './where';
import { snoozeChoices } from './snooze';
import { currentFolder } from './folder';
import { record, text } from './guards';
import { ACCESS, Item, LiveConnection, MODES, ModelSelection, withPromptOptions } from './live';
import { answersFor, approvalChoices, PageMessage } from './pageData';
import { T3Server } from './server';
import { environmentId, samePath } from './t3env';

/** The page's request, and the T3 command it stands for. */
const MANAGE: Readonly<Record<string, { readonly type: string; readonly reason?: string }>> = {
  pin: { type: 'thread.pin' },
  unpin: { type: 'thread.unpin' },
  archive: { type: 'thread.archive' },
  settle: { type: 'thread.settle' },
  unsettle: { type: 'thread.unsettle', reason: 'user' },
  unsnooze: { type: 'thread.unsnooze', reason: 'user' },
};

/** The ways to fork. T3 can only fork from a turn that has finished, so a thread that has none yet can only be a side chat. */
const FORKS = [
  { label: 'Fork from the latest finished turn', sideChat: false },
  { label: 'Side chat (can be merged back in T3)', sideChat: true },
] as const;

export class ChatActions {
  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly server: T3Server,
    private readonly output: vscode.OutputChannel,
    private readonly session: ChatSession,
    private readonly attachments: Attachments,
    /** Tells the page its message is on its way. */
    private readonly handleSent: () => Promise<unknown>
  ) {}

  select({ threadId }: PageMessage): void {
    const isKnown = this.session.visible().some((t) => t.id === threadId);
    this.session.show(isKnown ? threadId : undefined);
  }

  /** Pins, settles, wakes or archives a thread, as T3's own list does. */
  async manage({ type, threadId }: PageMessage): Promise<void> {
    const known = this.session.visible().find((t) => t.id === threadId);
    const command = MANAGE[type];
    if (!known || !command || !this.session.connection) {
      throw new Error('That thread is gone.');
    }
    await this.session.connection.command({ ...command, threadId: known.id });
    this.output.appendLine(`[skirnir] Chat: ${command.type} for thread ${known.id}.`);
  }

  /** Asks how long to hide a thread, because a webview can't, and snoozes it that long. */
  async snooze({ threadId }: PageMessage): Promise<void> {
    const known = this.session.visible().find((t) => t.id === threadId);
    if (!known || !this.session.connection) {
      throw new Error('That thread is gone.');
    }
    const choices = snoozeChoices(new Date());
    const pick = await vscode.window.showQuickPick(
      choices.map((c) => c.label),
      { title: 'Snooze thread', placeHolder: 'It comes back after this, or when it needs you' }
    );
    const until = choices.find((c) => c.label === pick)?.until;
    if (until) {
      await this.session.connection.command({ type: 'thread.snooze', threadId: known.id, snoozedUntil: until });
      this.output.appendLine(`[skirnir] Chat: thread ${known.id} snoozed until ${until}.`);
    }
  }

  /** Asks for a folder, because a webview can't, and adds it to T3 as a project. */
  async addFolder(): Promise<void> {
    const { connection } = this.session;
    if (!connection) {
      throw new Error('Not connected to T3. Open the chat tab and connect first.');
    }
    const [picked] =
      (await vscode.window.showOpenDialog({
        title: 'Add a folder as a T3 project',
        openLabel: 'Add Project',
        canSelectFolders: true,
        canSelectFiles: false,
        canSelectMany: false,
        defaultUri: vscode.Uri.file(currentFolder() ?? ''),
      })) ?? [];
    if (!picked) {
      return;
    }
    const root = picked.fsPath;
    const title = root.split(/[\\/]/).filter(Boolean).pop() ?? root;
    if ([...this.session.shell.projects.values()].some((p) => samePath(p.workspaceRoot, root))) {
      void vscode.window.showInformationMessage(`“${title}” is already a T3 project.`);
      return;
    }
    try {
      await connection.call('projects.mutate', { commandId: randomUUID(), type: 'project.create', projectId: randomUUID(), title, workspaceRoot: root });
    } catch (err) {
      throw new Error(`T3 could not add “${title}”: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
    }
    this.output.appendLine(`[skirnir] Chat: added ${root} as a T3 project.`);
    void vscode.window.showInformationMessage(`Added “${title}” to T3. Choose it in the thread list's folder menu.`);
  }

  /** Continues a thread in a new one: from its latest finished turn, or as a side chat that can be merged back. */
  async fork({ threadId }: PageMessage): Promise<void> {
    const known = this.session.visible().find((t) => t.id === threadId);
    if (!known || !this.session.connection) {
      throw new Error('That thread is gone.');
    }
    const choices = FORKS.map((f) => f.label);
    const pick = await vscode.window.showQuickPick(choices, { title: `Fork “${known.title}”`, placeHolder: 'What should the new thread start from?' });
    const choice = FORKS.find((f) => f.label === pick);
    if (!choice) {
      return;
    }
    const targetThreadId = randomUUID();
    await this.session.connection.command({
      type: 'thread.fork',
      createdBy: 'user',
      creationSource: 'web',
      sourceThreadId: known.id,
      targetThreadId,
      sourcePoint: { type: 'latest_stable' },
      sideChat: choice.sideChat,
      title: `${known.title} (${choice.sideChat ? 'side chat' : 'fork'})`.slice(0, 200),
    });
    this.output.appendLine(`[skirnir] Chat: thread ${known.id} forked to ${targetThreadId}.`);
    this.session.showLaunched(targetThreadId);
  }

  /** Asks for a new title, because a webview can't, and gives the thread that one. */
  async rename({ threadId }: PageMessage): Promise<void> {
    const known = this.session.visible().find((t) => t.id === threadId);
    if (!known || !this.session.connection) {
      throw new Error('That thread is gone.');
    }
    const title = (await vscode.window.showInputBox({ title: 'Rename thread', value: known.title }))?.trim();
    if (title && title !== known.title) {
      await this.session.connection.command({ type: 'thread.metadata.update', threadId: known.id, title: title.slice(0, 200) });
    }
  }

  async openInT3(): Promise<void> {
    // The thread open at the click: another may be chosen while a server starts.
    const { threadId } = this.session;
    // The thread's address comes from the server, so it has to be up first.
    await this.server.start();
    await openT3(this.context, this.server, threadId ? { path: await this.threadPath(threadId) } : {});
  }

  async send(message: PageMessage): Promise<void> {
    const { threadId, connection, thread, shell } = this.session;
    const typed = message.text?.trim() ?? '';
    if ((!typed && this.attachments.isEmpty) || !connection) {
      throw new Error('Not connected to T3, so nothing was sent.');
    }
    if (!threadId) {
      return this.launch(connection, typed, message);
    }
    const selection = shell.threads.get(threadId)?.modelSelection;
    const { text, attachments, sent, context } = await this.compose(connection, typed, selection, message.mentions);
    await connection.command({
      type: 'message.dispatch',
      createdBy: 'user',
      creationSource: 'web',
      threadId,
      messageId: randomUUID(),
      text,
      ...(context ? { context } : {}),
      attachments,
      dispatchMode: dispatchModeFor(thread.activeRunId, message.delivery),
    });
    sent();
    this.session.draw();
    await this.handleSent();
  }

  async fetchOutput({ itemId }: PageMessage): Promise<void> {
    const { threadId, thread, connection } = this.session;
    if (threadId && itemId && thread.list().some((i) => i.id === itemId && i.outputOmitted)) {
      const result = await connection?.call('orchestration.getTurnItem', { threadId, itemId });
      thread.keepOutput(itemId, record(record(result).item).output ?? '(no output)');
      this.session.draw();
    }
  }

  /** Edits, removes or sends a queued message, or lets a held queue go on. The page names the run by itemId. */
  async queue({ type, itemId }: PageMessage): Promise<void> {
    const { threadId, thread, connection } = this.session;
    const queued = thread.queue().find((q) => q.runId === itemId);
    if (!threadId || !connection) {
      throw new Error('Not connected to T3.');
    }
    if (type === 'queueResume') {
      await connection.command({ type: 'queue.resume', threadId });
      return;
    }
    if (!queued) {
      throw new Error('That message has already been sent.');
    }
    const runId = queued.runId;
    if (type === 'queueRemove') {
      await connection.command({ type: 'queued-run.cancel', threadId, runId });
    } else if (type === 'queueStart') {
      await connection.command({ type: 'queued-run.start', threadId, runId });
    } else {
      const text = (await vscode.window.showInputBox({ title: 'Edit queued message', value: queued.text, ignoreFocusOut: true }))?.trim();
      if (text && text !== queued.text) {
        await connection.command({ type: 'queued-run.edit', threadId, runId, text });
      }
    }
    this.output.appendLine(`[skirnir] Chat: ${type} in thread ${threadId}.`);
  }

  /** Opens what an agent changed in a file as a diff. Asks T3 for the item when the stream left the change out. */
  async openDiff({ itemId }: PageMessage): Promise<void> {
    const { threadId, thread, connection } = this.session;
    const held = thread.list().find((i) => i.id === itemId && i.type === 'file_change');
    if (!threadId || !itemId || !held) {
      throw new Error('That change is gone.');
    }
    if (await openChange(held)) {
      return;
    }
    const fetched = record(record(await connection?.call('orchestration.getTurnItem', { threadId, itemId })).item);
    const merged: Item = { ...held, diffStr: text(fetched.diffStr), oldStr: text(fetched.oldStr), newStr: text(fetched.newStr) };
    if (!(await openChange(merged))) {
      void vscode.window.showInformationMessage(`T3 did not send what changed in ${held.fileName ?? 'that file'}.`);
    }
  }

  async attachFile(): Promise<void> {
    const folder = currentFolder();
    const files = await vscode.window.showOpenDialog({
      title: 'Attach to the next message',
      openLabel: 'Attach',
      canSelectMany: true,
      defaultUri: folder ? vscode.Uri.file(folder) : undefined,
    });
    if (files) {
      await this.attachments.addFiles(files);
    }
  }

  async stop(): Promise<void> {
    const { threadId, thread, connection } = this.session;
    const runId = thread.activeRunId;
    if (threadId && runId) {
      await connection?.command({ type: 'run.interrupt', threadId, runId });
    }
  }

  async decide(message: PageMessage): Promise<void> {
    const { threadId, requestId } = this.waitingRequest(message, 'request');
    const asked = this.requestItem('approval_request', requestId);
    const decision = asked && approvalChoices(asked).find((c) => c.decision === message.decision)?.decision;
    if (!decision) {
      throw new Error("That choice isn't offered for this request.");
    }
    this.output.appendLine(`[skirnir] Chat: ${decision} in thread ${threadId}.`);
    await this.session.connection?.command({ type: 'runtime-request.respond', threadId, requestId, decision });
  }

  async answer(message: PageMessage): Promise<void> {
    const { threadId, requestId } = this.waitingRequest(message, 'question');
    const asked = this.requestItem('user_input_request', requestId);
    const answers = answersFor(asked?.questions ?? [], message.answers);
    await this.session.connection?.command({ type: 'runtime-request.respond', threadId, requestId, answers });
  }

  /** Changes the open thread's model, its settings or its access, for the next turn. */
  async change(message: PageMessage): Promise<void> {
    const { threadId, connection } = this.session;
    if (!threadId || threadId !== message.threadId) {
      return;
    }
    const thread = this.session.shell.threads.get(threadId);
    if (!connection || !thread) {
      throw new Error('Not connected to this thread, so nothing was changed.');
    }
    if (thread.activeRunId || this.session.thread.activeRunId) {
      throw new Error('Wait until the agent is done, or stop it, before changing the model, mode or access.');
    }
    await this.changeModel(connection, threadId, thread.modelSelection, message);
    await this.changeMode(connection, threadId, thread.interactionMode, message.mode);
    const { access } = message;
    if (ACCESS.some((a) => a.value === access) && access !== thread.runtimeMode) {
      await connection.command({ type: 'thread.runtime-mode.set', threadId, runtimeMode: access });
      this.output.appendLine(`[skirnir] Chat: thread ${threadId} now has access ${access}.`);
    }
  }

  private async changeMode(
    connection: LiveConnection,
    threadId: string,
    current: string | undefined,
    mode: string | undefined
  ): Promise<void> {
    if (MODES.some((m) => m.value === mode) && mode !== (current ?? 'default')) {
      await connection.command({ type: 'thread.interaction-mode.set', threadId, interactionMode: mode });
      this.output.appendLine(`[skirnir] Chat: thread ${threadId} now works in mode ${mode}.`);
    }
  }

  private async changeModel(
    connection: LiveConnection,
    threadId: string,
    current: ModelSelection | undefined,
    { model, options }: PageMessage
  ): Promise<void> {
    const chosen = this.session.models.find((m) => modelKey(m) === model);
    const isSameModel = Boolean(current && modelKey(current) === model);
    if (!chosen || (isSameModel && options === undefined)) {
      return;
    }
    const modelSelection = selectionFor(chosen, options);
    await connection.command({ type: 'thread.model-selection.set', threadId, modelSelection });
    const settings = (modelSelection.options ?? []).map((o) => `${o.id}=${o.value}`).join(' ');
    this.output.appendLine(`[skirnir] Chat: thread ${threadId} now uses ${chosen.instanceId} ${chosen.model} ${settings}`);
  }

  private requestItem(type: string, requestId: string): Item | undefined {
    return this.session.thread.list().find((i) => i.type === type && i.requestId === requestId);
  }

  /** The request the message is about: only one this thread waits on, and only the thread shown. */
  private waitingRequest(message: PageMessage, what: string): { threadId: string; requestId: string } {
    const { threadId, thread } = this.session;
    const { requestId } = message;
    if (!threadId || threadId !== message.threadId || !requestId || !thread.isPending(requestId)) {
      throw new Error(`That ${what} is no longer waiting for an answer.`);
    }
    return { threadId, requestId };
  }

  /** The message to send: the typed text with its quotes, and the files uploaded. */
  /** The message with its mentioned threads linked, and the context records T3 keeps for them. */
  private async mention(typed: string, requested: unknown): Promise<{ text: string; context?: { version: 1; records: ThreadRecord[] } }> {
    const requests = mentionRequests(requested);
    if (!requests.length) {
      return { text: typed };
    }
    const known = new Map(this.session.visible().map((t) => [t.id, t.title]));
    const environment = await environmentId(this.server.url && new URL(this.server.url).origin);
    const { text, records } = withThreadMentions(typed, requests, known, environment);
    return { text, context: records.length ? { version: 1, records } : undefined };
  }

  private async compose(connection: LiveConnection, typed: string, selection?: ModelSelection, mentioned?: unknown) {
    const { quotes, attachments, sent } = await this.attachments.upload(connection);
    const linked = await this.mention(typed, mentioned);
    typed = linked.text;
    const model = selection && this.session.models.find((m) => modelKey(m) === modelKey(selection));
    const message = [typed, ...quotes].filter(Boolean).join('\n\n');
    const text = withPromptOptions(message, model?.settings ?? [], selection?.options);
    return { text, attachments, sent, context: linked.context };
  }

  /** Starts a thread in the open folder with its first message. */
  private async launch(connection: LiveConnection, typed: string, { model, access, options, mode, where, mentions }: PageMessage): Promise<void> {
    const project = this.session.project();
    const chosen = this.session.models.find((m) => modelKey(m) === model);
    if (!project || !chosen || !ACCESS.some((a) => a.value === access)) {
      throw new Error('Choose a model and access level first. Is an agent signed in in T3?');
    }
    const modelSelection = selectionFor(chosen, options);
    // Plan only where the agent has it; the choice is kept either way.
    const interactionMode = mode === 'plan' && chosen.canPlan ? 'plan' : 'default';
    await this.context.workspaceState.update(CHOICE_KEY, { ...modelSelection, access, mode });
    const first = typed.split('\n')[0] || this.attachments.firstLabel || 'New thread';
    const { text, attachments, sent, context } = await this.compose(connection, typed, modelSelection, mentions);
    const threadId = randomUUID();
    await connection.call('orchestration.launchThread', {
      commandId: randomUUID(),
      threadId,
      projectId: project.id,
      title: first.slice(0, 80),
      generateTitle: true,
      modelSelection,
      runtimeMode: access,
      interactionMode,
      workspaceStrategy: strategyFor(where, this.session.branches?.names ?? []),
      initialMessage: { messageId: randomUUID(), text, ...(context ? { context } : {}), attachments },
    });
    sent();
    await this.handleSent();
    this.session.showLaunched(threadId);
    // A worktree can start a new branch.
    void this.session.loadBranches();
  }

  private async threadPath(threadId: string): Promise<string> {
    const id = await environmentId(this.server.url && new URL(this.server.url).origin);
    if (!id) {
      throw new Error("T3 didn't say which environment it is.");
    }
    return `/${id}/${encodeURIComponent(threadId)}`;
  }
}
