// Where the chat view lives. VS Code and most forks show it in the secondary side bar. Some editors
// refuse a container there (Grok Build reserves it for its own agent), so the chat view is dropped and
// its command never exists; those get a second Chat view in the bottom panel instead.
import * as vscode from 'vscode';

export type ChatHome = 'sideBar' | 'panel';

/** The setting `skirnir.chatPlacement`. */
export type Placement = 'auto' | 'view' | 'editor';

/**
 * Whether the chat opens as an editor tab instead of in its view. Only when asked for: the editor
 * area stays free of panels by default, in every editor (Cursor and Grok Build show the view in an
 * Explorer pane, where the Open Chat in Editor command is the way to a tab).
 */
export function usesEditorTab(placement: Placement): boolean {
  return placement === 'editor';
}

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
