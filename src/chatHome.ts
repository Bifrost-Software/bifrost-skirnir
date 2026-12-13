// Where the chat view lives. VS Code and most forks show it in the secondary side bar. Some editors
// refuse a container there (Grok Build reserves it for its own agent), so the chat view is dropped and
// its command never exists; those get a second Chat view in the bottom panel instead.
import * as vscode from 'vscode';

export type ChatHome = 'sideBar' | 'panel';

/** The command VS Code registers for a contributed view: its absence means the editor dropped it. */
const SIDE_BAR_FOCUS = 'skirnir.chat.focus';
const PANEL_FOCUS = 'skirnir.chatPanel.focus';

/** Where the chat goes, from the commands the editor has registered. */
export function homeFor(commands: readonly string[]): ChatHome {
  return commands.includes(SIDE_BAR_FOCUS) ? 'sideBar' : 'panel';
}

/** Decides where the chat goes and, for the panel, switches its view on. */
export async function chooseHome(): Promise<ChatHome> {
  const home = homeFor(await vscode.commands.getCommands(true));
  await vscode.commands.executeCommand('setContext', 'skirnir.chatInPanel', home === 'panel');
  return home;
}

/** The command that brings the chat's view forward. */
export function focusCommand(home: ChatHome): string {
  return home === 'sideBar' ? SIDE_BAR_FOCUS : PANEL_FOCUS;
}
