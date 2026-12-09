import * as vscode from 'vscode';
import { T3Server } from './server';

// T3 refuses to be framed, so it needs a real browser tab rather than a webview.
// This command isn't part of the extension API, hence the availability check.
const INTEGRATED_BROWSER = 'workbench.action.browser.open';

type Target = 'integrated' | 'external';

/**
 * Opens T3 in VS Code's browser or the system browser, logging that browser in
 * the first time (or again when `forcePair` is set).
 */
export async function openT3(
  context: vscode.ExtensionContext,
  server: T3Server,
  options: { external?: boolean; forcePair?: boolean; /** A page in T3 to go to. */ path?: string } = {}
): Promise<void> {
  const address = await server.start();
  const hasIntegrated = (await vscode.commands.getCommands(true)).includes(INTEGRATED_BROWSER);
  const target: Target = options.external || !hasIntegrated ? 'external' : 'integrated';

  // Each browser keeps its own login cookie, so remember them separately.
  const pairedKey = `paired:${target}:${address}`;
  let link = server.takePairingUrl();
  if (!link && (options.forcePair || !context.globalState.get<boolean>(pairedKey))) {
    // With skirnir.serverUrl the server may be on another machine, where pairCommand can't reach it.
    const configured = vscode.workspace.getConfiguration('skirnir').get<string>('serverUrl', '').trim();
    if (options.forcePair || !configured) {
      link = await server.createPairingUrl();
    }
  }

  // A login link always lands on T3's start page, so a page is only requested once logged in.
  const page = options.path ? new URL(options.path, address).toString() : address;
  const url = await toClientUrl(link ? freshLoad(link) : page);
  if (target === 'integrated') {
    await vscode.commands.executeCommand(INTEGRATED_BROWSER, {
      url,
      openToSide: true,
      reuseUrlFilter: `${new URL(url).origin}/**`,
    });
  } else {
    // A Uri would percent-encode the "=" in "#token=…" and break pairing; the string form is passed through.
    await vscode.env.openExternal(url as unknown as vscode.Uri);
  }
  if (link) {
    await context.globalState.update(pairedKey, true);
    if (options.path) {
      // Let the login finish, then go to the page.
      await new Promise((resolve) => setTimeout(resolve, 2500));
      await openT3(context, server, { external: options.external, path: options.path });
    }
  }
}

/**
 * A tab already on T3's pairing page treats a new "#token=…" as a jump within the page
 * and never reads it. A changing query forces a real page load.
 */
function freshLoad(link: string): string {
  const url = new URL(link);
  url.searchParams.set('r', Date.now().toString(36));
  return url.toString();
}

/** Maps localhost ports through Remote SSH / WSL / Codespaces, keeping the path and token as they are. */
async function toClientUrl(url: string): Promise<string> {
  if (!vscode.env.remoteName) {
    return url;
  }
  const parsed = new URL(url);
  const mapped = await vscode.env.asExternalUri(vscode.Uri.parse(parsed.origin));
  return mapped.toString(true).replace(/\/$/, '') + parsed.pathname + parsed.search + parsed.hash;
}
