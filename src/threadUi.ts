// How a thread looks in the tree, and how its questions are asked.
import * as vscode from 'vscode';
import { ACTIVE, Question, Thread } from './threadData';

export function treeItem(thread: Thread): vscode.TreeItem {
  // What a thread needs goes first: a long title pushes the description out of a narrow view.
  const item = new vscode.TreeItem(thread.needs ? `Needs ${thread.needs}: ${thread.title}` : thread.title);
  item.id = thread.threadId;
  const state = thread.needs ? `needs your ${thread.needs}` : thread.status.replace('_', ' ');
  item.description = thread.needs ? age(thread.updatedAt) : `${state} · ${age(thread.updatedAt)}`;
  item.tooltip = `${thread.title}\n${state}\n${thread.model}`;
  item.iconPath = icon(thread);
  item.contextValue = ['thread', ACTIVE.includes(thread.status) ? 'active' : '', thread.needs ?? ''].join(' ');
  item.command = { command: 'skirnir.openThreadInChat', title: 'Open in Chat', arguments: [thread] };
  return item;
}

export async function ask(question: Question): Promise<string | string[] | undefined> {
  const title = question.header;
  const options = question.options.map((o) => ({ label: o.label, detail: o.description, value: o.value ?? o.label }));
  const type = () => vscode.window.showInputBox({ title, prompt: question.question, ignoreFocusOut: true });
  if (!options.length) {
    return type();
  }
  const other: { label: string; detail?: string; value?: string } = { label: 'Type another answer…', detail: '' };
  const items = question.allowCustomAnswer ? [...options, other] : options;
  const settings = { title, placeHolder: question.question, ignoreFocusOut: true };
  if (question.multiSelect) {
    const picked = await vscode.window.showQuickPick(options, { ...settings, canPickMany: true });
    return picked?.map((p) => p.value);
  }
  const picked = await vscode.window.showQuickPick(items, settings);
  return picked && (picked.value ?? type());
}

function age(iso: string): string {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (minutes < 1) {
    return 'now';
  }
  if (minutes < 60) {
    return `${minutes}m`;
  }
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.round(hours / 24)}d`;
}

function icon(thread: Thread): vscode.ThemeIcon {
  if (thread.needs) {
    return new vscode.ThemeIcon('bell-dot', new vscode.ThemeColor('list.warningForeground'));
  }
  switch (thread.status) {
    case 'completed':
      return new vscode.ThemeIcon('pass');
    case 'failed':
      return new vscode.ThemeIcon('error', new vscode.ThemeColor('list.errorForeground'));
    case 'interrupted':
    case 'cancelled':
    case 'rolled_back':
      return new vscode.ThemeIcon('circle-slash');
    case 'idle':
      return new vscode.ThemeIcon('circle-outline');
    default:
      return new vscode.ThemeIcon('loading~spin');
  }
}
