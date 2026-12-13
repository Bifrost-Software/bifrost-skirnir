// Where the chat view lives. VS Code and most forks show it in the secondary side bar. Some editors
// refuse a container there (Grok Build reserves it for its own agent), so the chat view is dropped and
// its command never exists; those get a second Chat view in the bottom panel instead.
import * as vscode from 'vscode';

export type ChatHome = 'sideBar' | 'panel';

/** The setting `skirnir.chatPlacement`. */
export type Placement = 'auto' | 'view' | 'editor';

/**
 * Whether the chat opens as an editor tab instead of in its view. Cursor and Grok Build (still
 * called Cursor in its own name) keep the secondary side bar for their agent and move the chat
 * into a narrow Explorer pane, so there a tab is roomier. Elsewhere the view is used.
 */
export function usesEditorTab(placement: Placement, appName: string): boolean {
  if (placement !== 'auto') {
    return placement === 'editor';
  }
  return /\b(cursor|grok)\b/i.test(appName);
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
