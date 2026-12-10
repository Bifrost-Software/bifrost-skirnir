import * as vscode from 'vscode';
import { T3Server } from './server';
import { openT3 } from './browser';
import { ChatView } from './chat';
import { Thread, ThreadsView } from './threads';

let server: T3Server | undefined;

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel('Skírnir');
  server = new T3Server(output);
  const t3 = server;

  // Status bar: shows server state, click opens the panel.
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  status.command = 'skirnir.openPanel';
  const updateStatus = () => {
    switch (t3.state) {
      case 'starting':
        status.text = '$(loading~spin) Skírnir';
        status.tooltip = 'Skírnir: T3 Code is starting…';
        break;
      case 'running':
      case 'external':
        status.text = '$(hubot) Skírnir';
        status.tooltip = `Skírnir: T3 Code running at ${t3.url}${t3.state === 'external' ? ' (external)' : ''}. Click to open.`;
        break;
      case 'error':
        status.text = '$(error) Skírnir';
        status.tooltip = `Skírnir: T3 Code failed: ${t3.lastError ?? ''}`;
        break;
      default:
        status.text = '$(circle-slash) Skírnir';
        status.tooltip = 'Skírnir: T3 Code is stopped. Click to start and open.';
    }
    status.show();
  };
  t3.onDidChange(updateStatus);
  updateStatus();

  const threads = new ThreadsView(context, t3, output);
  const chat = new ChatView(context, t3, output);

  const withErrors = <A extends unknown[]>(fn: (...args: A) => Promise<unknown>) => async (...args: A) => {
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

  context.subscriptions.push(
    output,
    status,
    t3,
    vscode.commands.registerCommand('skirnir.openPanel', withErrors(() => openT3(context, t3))),
    vscode.commands.registerCommand('skirnir.pairBrowser', withErrors(() => openT3(context, t3, { forcePair: true }))),
    vscode.commands.registerCommand('skirnir.startServer', withErrors(() => t3.start())),
    vscode.commands.registerCommand(
      'skirnir.stopServer',
      withErrors(async () => {
        if (t3.state !== 'external') {
          return t3.stop();
        }
        void vscode.window.showInformationMessage(
          `Skírnir didn't start the T3 server at ${t3.url} in this window, so it can't stop it. ` +
            "If the desktop app runs it, quit the app. Otherwise end the server's process."
        );
      })
    ),
    vscode.commands.registerCommand('skirnir.restartServer', withErrors(() => t3.restart())),
    vscode.commands.registerCommand('skirnir.openInBrowser', withErrors(() => openT3(context, t3, { external: true }))),
    vscode.commands.registerCommand('skirnir.showOutput', () => output.show()),
    threads,
    chat,
    vscode.commands.registerCommand('skirnir.disconnectChat', withErrors(() => chat.forget())),
    vscode.commands.registerCommand(
      'skirnir.addToChat',
      withErrors((uri?: vscode.Uri, uris?: vscode.Uri[]) => chat.add(uri, uris))
    ),
    vscode.commands.registerCommand('skirnir.signIn', withErrors(() => threads.signIn())),
    vscode.commands.registerCommand('skirnir.signOut', withErrors(() => threads.signOut())),
    vscode.commands.registerCommand('skirnir.refreshThreads', withErrors(() => threads.refresh())),
    vscode.commands.registerCommand('skirnir.newThread', withErrors(() => threads.newThread())),
    vscode.commands.registerCommand('skirnir.sendToThread', withErrors((uri?: vscode.Uri) => threads.sendToThread(uri))),
    vscode.commands.registerCommand('skirnir.showThread', withErrors((t?: Thread) => threads.showThread(t))),
    vscode.commands.registerCommand('skirnir.replyThread', withErrors((t?: Thread) => threads.reply(t))),
    vscode.commands.registerCommand('skirnir.answerThread', withErrors((t?: Thread) => threads.answer(t))),
    vscode.commands.registerCommand('skirnir.stopThread', withErrors((t?: Thread) => threads.interrupt(t))),
    vscode.commands.registerCommand('skirnir.openThread', withErrors((t?: Thread) => threads.openInT3(t))),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('skirnir.serverUrl') || e.affectsConfiguration('skirnir.command')) {
        void vscode.window
          .showInformationMessage('T3 settings changed. Restart the T3 server to apply them?', 'Restart')
          .then((pick) => pick && vscode.commands.executeCommand('skirnir.restartServer'));
      }
    })
  );

  const cfg = vscode.workspace.getConfiguration('skirnir');
  if (cfg.get<boolean>('autoStart', false) && vscode.workspace.workspaceFolders?.length) {
    void t3.start().catch(() => undefined);
  }
}

export async function deactivate(): Promise<void> {
  const keep = vscode.workspace.getConfiguration('skirnir').get<boolean>('keepServerRunning', false);
  if (server && !keep) {
    await server.stop();
  }
}
