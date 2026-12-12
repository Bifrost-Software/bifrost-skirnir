// Shows an agent's change to a file in VS Code's own diff editor. The two sides are held here as
// read-only documents, since the agent's "before" is not a file on disk.
import * as vscode from 'vscode';
import { sidesOfChange } from './diff';
import { Item } from './live';

const SCHEME = 'skirnir-diff';

/** The text behind each address handed to the diff editor. */
class SidesProvider implements vscode.TextDocumentContentProvider {
  readonly texts = new Map<string, string>();
  provideTextDocumentContent(uri: vscode.Uri): string {
    return this.texts.get(uri.toString()) ?? '';
  }
}

const provider = new SidesProvider();
let counter = 0;

/** Makes the diff documents readable; call once at start. */
export function registerDiffView(): vscode.Disposable {
  return vscode.workspace.registerTextDocumentContentProvider(SCHEME, provider);
}

/** Opens the item's change in the diff editor. False when T3 gave no change to show. */
export async function openChange(item: Item): Promise<boolean> {
  const sides = sidesOfChange(item);
  if (!sides) {
    return false;
  }
  const name = item.fileName ?? 'file';
  const base = name.split(/[\\/]/).pop() ?? name;
  counter += 1;
  const make = (side: string, text: string): vscode.Uri => {
    const uri = vscode.Uri.from({ scheme: SCHEME, path: `/${side}/${base}`, query: String(counter) });
    provider.texts.set(uri.toString(), text);
    return uri;
  };
  await vscode.commands.executeCommand('vscode.diff', make('before', sides.before), make('after', sides.after), `${base} (agent's change)`);
  return true;
}
