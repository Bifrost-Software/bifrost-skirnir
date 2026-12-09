import * as vscode from 'vscode';
import { T3Server } from './server';
import { openT3 } from './browser';

let server: T3Server | undefined;

export function activate(context: vscode.ExtensionContext): void {
  const output = vscode.window.createOutputChannel('T3 Code');
  server = new T3Server(output);
  const t3 = server;

  // Status bar: shows server state, click opens the panel.
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  status.command = 't3.openPanel';
  const updateStatus = () => {
    switch (t3.state) {
      case 'starting':
        status.text = '$(loading~spin) T3';
        status.tooltip = 'T3 Code is starting…';
        break;
      case 'running':
      case 'external':
        status.text = '$(hubot) T3';
        status.tooltip = `T3 Code running at ${t3.url}${t3.state === 'external' ? ' (external)' : ''}. Click to open.`;
        break;
      case 'error':
        status.text = '$(error) T3';
        status.tooltip = `T3 Code failed: ${t3.lastError ?? ''}`;
        break;
      default:
        status.text = '$(circle-slash) T3';
        status.tooltip = 'T3 Code is stopped. Click to start and open.';
    }
    status.show();
  };
  t3.onDidChange(updateStatus);
  updateStatus();

  const withErrors = (fn: () => Promise<unknown>) => async () => {
    try {
      await fn();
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
    vscode.commands.registerCommand('t3.openPanel', withErrors(() => openT3(context, t3))),
    vscode.commands.registerCommand('t3.pairBrowser', withErrors(() => openT3(context, t3, { forcePair: true }))),
    vscode.commands.registerCommand('t3.startServer', withErrors(() => t3.start())),
    vscode.commands.registerCommand('t3.stopServer', withErrors(() => t3.stop())),
    vscode.commands.registerCommand('t3.restartServer', withErrors(() => t3.restart())),
    vscode.commands.registerCommand('t3.openInBrowser', withErrors(() => openT3(context, t3, { external: true }))),
    vscode.commands.registerCommand('t3.showOutput', () => output.show()),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('t3.serverUrl') || e.affectsConfiguration('t3.command')) {
        void vscode.window
          .showInformationMessage('T3 settings changed. Restart the T3 server to apply them?', 'Restart')
          .then((pick) => pick && vscode.commands.executeCommand('t3.restartServer'));
      }
    })
  );

  const cfg = vscode.workspace.getConfiguration('t3');
  if (cfg.get<boolean>('autoStart', false) && vscode.workspace.workspaceFolders?.length) {
    void t3.start().catch(() => undefined);
  }
}

export async function deactivate(): Promise<void> {
  const keep = vscode.workspace.getConfiguration('t3').get<boolean>('keepServerRunning', false);
  if (server && !keep) {
    await server.stop();
  }
}
