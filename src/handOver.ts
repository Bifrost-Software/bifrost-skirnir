// Frees T3 for its desktop app: T3 keeps its data for one server at a time.
import * as vscode from 'vscode';
import { T3Server } from './server';

export function workingMessage(count: number): string {
  const agents = count === 1 ? '1 agent is' : `${count} agents are`;
  return `${agents} still working. Stopping T3 ends their runs.`;
}

/** What to do about a server this window can't stop. */
const NOT_OURS =
  "Skírnir didn't start this T3 server, so it leaves it alone. If the desktop app runs it, nothing is in " +
  'its way. If another VS Code window started it, use Stop Server there or close that window. ' +
  "Otherwise end the server's process yourself.";

async function confirm(working: number): Promise<boolean> {
  if (working === 0) {
    return true;
  }
  const stop = 'Stop T3';
  const pick = await vscode.window.showWarningMessage(workingMessage(working), { modal: true }, stop);
  return pick === stop;
}

/**
 * Stops the T3 server so the desktop app can use T3's data. Skírnir starts nothing again by itself,
 * and connects to the desktop app once it runs.
 * @param working How many agents are working, as far as Skírnir can see.
 */
export async function handOver(t3: T3Server, working: () => number): Promise<void> {
  if (t3.state === 'stopped' || t3.state === 'error') {
    void vscode.window.showInformationMessage('Skírnir has no T3 server running, so T3 is free for the desktop app.');
    return;
  }
  if (!(await confirm(working()))) {
    return;
  }
  const isStopped = t3.state === 'external' ? await t3.stopRemembered() : (await t3.stop(), true);
  if (!isStopped) {
    void vscode.window.showInformationMessage(NOT_OURS);
    return;
  }
  void vscode.window.showInformationMessage(
    'T3 is stopped. Open the T3 desktop app now; Skírnir connects to it by itself.'
  );
}
