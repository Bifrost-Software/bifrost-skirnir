// The workspace folder Skírnir works in: with several folders open, the one being edited.
import * as vscode from 'vscode';
import { chooseFolder } from './folderChoice';

let current: string | undefined;
const changed = new vscode.EventEmitter<void>();

/** Fires when Skírnir starts working in another folder. */
export const onDidChangeFolder = changed.event;

/** The folder the chat, the Threads view and the server work in, if a folder is open. */
export function currentFolder(): string | undefined {
  current ??= pick();
  return current;
}

function pick(): string | undefined {
  const folders = (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath);
  const uri = vscode.window.activeTextEditor?.document.uri;
  const editorFolder = uri && vscode.workspace.getWorkspaceFolder(uri)?.uri.fsPath;
  return chooseFolder(folders, editorFolder, current);
}

function update(): void {
  const before = current;
  current = pick();
  if (current !== before) {
    changed.fire();
  }
}

/** Starts following the editor. Dispose to stop. */
export function followFolder(): vscode.Disposable {
  current = pick();
  return vscode.Disposable.from(
    vscode.window.onDidChangeActiveTextEditor(update),
    vscode.workspace.onDidChangeWorkspaceFolders(update)
  );
}
