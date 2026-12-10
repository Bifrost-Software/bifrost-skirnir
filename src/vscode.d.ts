// VS Code also accepts a string here and passes it on unchanged. A Uri would percent-encode
// the "=" in "#token=…" and break pairing.
import 'vscode';

declare module 'vscode' {
  export namespace env {
    export function openExternal(target: string): Thenable<boolean>;
  }
}
