import * as vscode from 'vscode';
import { T3Server } from './server';
import { openT3 } from './browser';
import { ChatView } from './chat';
import { currentFolder, followFolder } from './folder';
import { registerDiffView } from './diffView';
import { handOver } from './handOver';
import { reportProblem } from './reportProblem';
import { Thread, ThreadsView } from './threads';

let server: T3Server | undefined;

/** Wraps a command so a failure is shown, with a way to the log. */
type WithErrors = <A extends unknown[]>(fn: (...args: A) => Promise<unknown>) => (...args: A) => Promise<void>;

/** What the extension offers other code: the tests run inside VS Code use it to see which folder is followed. */
export interface SkirnirApi {
  folder(): string | undefined;
}

export function activate(context: vscode.ExtensionContext): SkirnirApi {
  const output = vscode.window.createOutputChannel('Skírnir');
  // Which editor this is, so a problem on a fork can be told apart from one in VS Code.
  const { appName, uriScheme, appHost } = vscode.env;
  output.appendLine(`[skirnir] Editor: ${appName} (${uriScheme}, host ${appHost}), VS Code ${vscode.version}`);
  server = new T3Server(output, context.globalState);
  const t3 = server;
  const status = statusBar(t3);
  const threads = new ThreadsView(context, t3, output);
  const chat = new ChatView(context, t3, output);
  const withErrors = errorReporter(output);

  context.subscriptions.push(
    followFolder(),
    output,
    status,
    t3,
    ...serverCommands(context, t3, output, withErrors, () => chat.workingCount()),
    threads,
    chat,
    registerDiffView(),
    ...chatCommands(chat, withErrors),
    ...threadCommands(threads, chat, withErrors),
    vscode.workspace.onDidChangeConfiguration(handleSettingsChange)
  );

  const cfg = vscode.workspace.getConfiguration('skirnir');
  if (cfg.get<boolean>('autoStart', false) && vscode.workspace.workspaceFolders?.length) {
    void t3.start().catch(() => undefined);
  }
  return { folder: currentFolder };
}

export async function deactivate(): Promise<void> {
  const shouldKeep = vscode.workspace.getConfiguration('skirnir').get<boolean>('keepServerRunning', false);
  if (server && !shouldKeep) {
    await server.stop();
  }
}

/** Shows the server's state; a click opens T3. */
function statusBar(t3: T3Server): vscode.StatusBarItem {
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  status.command = 'skirnir.openPanel';
  const update = (): void => {
    const { text, tooltip } = statusOf(t3);
    status.text = text;
    status.tooltip = tooltip;
    status.show();
  };
  t3.onDidChange(update);
  update();
  return status;
}

function statusOf(t3: T3Server): { text: string; tooltip: string } {
  switch (t3.state) {
    case 'starting':
      return { text: '$(loading~spin) Skírnir', tooltip: 'Skírnir: T3 Code is starting…' };
    case 'running':
    case 'external': {
      const external = t3.state === 'external' ? ' (external)' : '';
      return { text: '$(hubot) Skírnir', tooltip: `Skírnir: T3 Code running at ${t3.url}${external}. Click to open.` };
    }
    case 'error':
      return { text: '$(error) Skírnir', tooltip: `Skírnir: T3 Code failed: ${t3.lastError ?? ''}` };
    default:
      return { text: '$(circle-slash) Skírnir', tooltip: 'Skírnir: T3 Code is stopped. Click to start and open.' };
  }
}

function errorReporter(output: vscode.OutputChannel): WithErrors {
  return (fn) =>
    async (...args) => {
      try {
        await fn(...args);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const pick = await vscode.window.showErrorMessage(message, 'Show Log');
        if (pick) {
          output.show();
        }
      }
    };
}

function serverCommands(
  context: vscode.ExtensionContext,
  t3: T3Server,
  output: vscode.OutputChannel,
  withErrors: WithErrors,
  working: () => number
): vscode.Disposable[] {
  const { registerCommand } = vscode.commands;
  return [
    registerCommand('skirnir.openPanel', withErrors(() => openT3(context, t3))),
    registerCommand('skirnir.pairBrowser', withErrors(() => openT3(context, t3, { shouldForcePair: true }))),
    registerCommand('skirnir.startServer', withErrors(() => t3.start())),
    registerCommand('skirnir.stopServer', withErrors(() => handOver(t3, working))),
    registerCommand('skirnir.restartServer', withErrors(() => t3.restart())),
    registerCommand('skirnir.openInBrowser', withErrors(() => openT3(context, t3, { isExternal: true }))),
    registerCommand('skirnir.showOutput', () => output.show()),
    registerCommand('skirnir.reportProblem', withErrors(() => reportProblem(context))),
  ];
}

function chatCommands(chat: ChatView, withErrors: WithErrors): vscode.Disposable[] {
  const { registerCommand } = vscode.commands;
  return [
    registerCommand('skirnir.disconnectChat', withErrors(() => chat.forget())),
    registerCommand('skirnir.openChatInEditor', withErrors(() => Promise.resolve(chat.openInEditor()))),
    registerCommand('skirnir.addFolderAsProject', withErrors(() => chat.addFolder())),
    registerCommand('skirnir.addToChat', withErrors((uri?: vscode.Uri, uris?: vscode.Uri[]) => chat.add(uri, uris))),
  ];
}

/** Where the editor has no chat in the side bar, a thread opens in the chat as an editor tab. */
async function showThread(threads: ThreadsView, chat: ChatView, thread?: Thread): Promise<void> {
  if (thread && !(await chat.hasSideBar())) {
    await chat.show(thread.threadId);
    return;
  }
  await threads.showThread(thread);
}

function threadCommands(threads: ThreadsView, chat: ChatView, withErrors: WithErrors): vscode.Disposable[] {
  const { registerCommand } = vscode.commands;
  return [
    registerCommand('skirnir.signIn', withErrors(() => threads.signIn())),
    registerCommand('skirnir.cancelSignIn', () => threads.cancelSignIn()),
    registerCommand('skirnir.signOut', withErrors(() => threads.signOut())),
    registerCommand('skirnir.refreshThreads', withErrors(() => threads.refresh())),
    registerCommand('skirnir.newThread', withErrors(() => threads.newThread())),
    registerCommand('skirnir.sendToThread', withErrors((uri?: vscode.Uri) => threads.sendToThread(uri))),
    registerCommand('skirnir.showThread', withErrors((t?: Thread) => showThread(threads, chat, t))),
    registerCommand('skirnir.replyThread', withErrors((t?: Thread) => threads.reply(t))),
    registerCommand('skirnir.answerThread', withErrors((t?: Thread) => threads.answer(t))),
    registerCommand('skirnir.stopThread', withErrors((t?: Thread) => threads.interrupt(t))),
    registerCommand('skirnir.openThread', withErrors((t?: Thread) => threads.openInT3(t))),
  ];
}

function handleSettingsChange(event: vscode.ConfigurationChangeEvent): void {
  if (event.affectsConfiguration('skirnir.serverUrl') || event.affectsConfiguration('skirnir.command')) {
    void vscode.window
      .showInformationMessage('T3 settings changed. Restart the T3 server to apply them?', 'Restart')
      .then((pick) => pick && vscode.commands.executeCommand('skirnir.restartServer'));
  }
}
