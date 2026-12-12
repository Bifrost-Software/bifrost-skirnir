// The files of a folder, for "@" in the message box. The list is kept a few seconds, because it is asked for at every keystroke.
import * as vscode from 'vscode';

const KEPT_MS = 10_000;
const MOST = 5000;
const SKIPPED = '**/{node_modules,.git,out,dist,.vscode-test}/**';

let kept: { folder: string; at: number; files: Promise<string[]> } | undefined;

/** The folder's files as paths relative to it, with forward slashes. */
export function workspaceFiles(folder: string): Promise<string[]> {
  if (kept?.folder === folder && Date.now() - kept.at < KEPT_MS) {
    return kept.files;
  }
  const root = vscode.Uri.file(folder);
  const files = Promise.resolve(vscode.workspace.findFiles(new vscode.RelativePattern(root, '**/*'), SKIPPED, MOST)).then((uris) =>
    uris.map((uri) => vscode.workspace.asRelativePath(uri, false).replace(/\\/g, '/'))
  );
  kept = { folder, at: Date.now(), files };
  return files;
}
