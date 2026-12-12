// Opens a new bug report in the browser, with the versions already filled in.
import * as os from 'os';
import * as vscode from 'vscode';
import { record, text } from './guards';
import { reportUrl } from './report';
import { readServerVersion } from './runtime';

export async function reportProblem(context: vscode.ExtensionContext): Promise<void> {
  const editor = `${vscode.env.appName} ${vscode.version}, ${process.platform} ${os.arch()} (${os.release()})`;
  const link = reportUrl({ skirnir: text(record(context.extension.packageJSON).version) ?? 'unknown', t3: readServerVersion(), editor });
  await vscode.env.openExternal(vscode.Uri.parse(link));
}
