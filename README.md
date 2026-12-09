# T3 Code for VS Code

Runs the [T3 Code](https://github.com/pingdotgg/t3code) control plane for your workspace and opens T3's own web UI in VS Code's integrated browser. Every agent T3 supports (Claude Code, Codex, Cursor, OpenCode, Grok Build, ACP agents…) works here without extra code.

## Build and run

```powershell
npm install
```

Then press **F5** in VS Code. A second VS Code window (Extension Development Host) opens with the extension loaded. Open a project folder there, then run **T3: Open** from the Command Palette or click **T3** in the status bar.

To install it in your normal VS Code:

```powershell
npm run package
code --install-extension t3-code-vscode-0.2.2.vsix
```

## Commands

| Command | What it does |
|---|---|
| T3: Open | Starts T3 if needed and opens its UI beside your editor |
| T3: Pair Browser Again | Logs the browser in again, if T3 shows its pairing screen |
| T3: Start / Stop / Restart Server | Manage the server for this workspace |
| T3: Open in External Browser | Same UI in your normal browser |
| T3: Show Server Output | T3's log. It contains login tokens, so don't share it |

## Settings

If you leave the three commands at their defaults and `~/.t3/bin/t3` exists (the desktop app and the installer put it there), the extension uses it instead of `npx`. That needs no Node.js and matches your installed T3.

| Setting | Default | Notes |
|---|---|---|
| `t3.command` | `npx -y t3@latest serve` | Use `t3 serve` after installing the CLI (`irm https://t3.codes/install.ps1 \| iex`) for faster starts |
| `t3.pairCommand` | `npx -y t3@latest pair` | Use `t3 pair` if you changed `t3.command` to `t3 serve` |
| `t3.addWorkspaceProject` | `true` | Adds the open folder as a T3 project when the server starts. Not used with `t3.serverUrl`. A project you remove in T3 comes back at the next start unless you turn this off |
| `t3.projectCommand` | `npx -y t3@latest project add` | Use `t3 project add` if you changed `t3.command` to `t3 serve` |
| `t3.passWorkspaceFolder` | `false` | Appends the folder path to the command, as the working folder for agent sessions |
| `t3.serverUrl` | empty | Use a server you already run (e.g. `t3 up`) instead of starting one. Accepts a pairing link |
| `t3.autoStart` | `false` | Start T3 when a workspace opens |
| `t3.keepServerRunning` | `false` | Leave T3 running after VS Code closes (for phone access) |
| `t3.startupTimeoutSeconds` | `120` | First npx run downloads T3 |

## How it works

0. If a T3 server is already running, such as the desktop app's, the extension uses it and starts nothing.
1. Otherwise `server.ts` runs `t3.command` in the workspace folder and waits for T3's `Pairing URL:` line.
2. `browser.ts` opens that one-time link the first time, which logs the browser in. After that it opens the plain address.
3. If a T3 server is already running, the extension connects to it with `t3.pairCommand` and leaves it running.
4. Once the server is ready, it adds the first workspace folder with `t3.projectCommand`.
5. Closing VS Code kills the process tree of a server the extension started (`taskkill /T` on Windows).

## Limitations

- **Why not a panel?** T3 forbids being embedded in a frame, so it can't live in a webview.
- **Integrated browser.** The extension opens it with a command that isn't part of the VS Code extension API. If the command is missing, T3 opens in your normal browser.
- **Desktop app says "This T3 home is unavailable"?** The extension's own server is running, and only one server can use T3's data. Run **T3: Stop Server**, open the app, then click **T3** again. Opening the app first avoids this.
- **Pairing screen?** The login expired or was cleared. Run **T3: Pair Browser Again**. If `t3.serverUrl` points at another machine, paste a new pairing link from that machine into the setting instead.
