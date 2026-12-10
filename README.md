# Skírnir

*An unofficial companion for T3 Code. Not affiliated with, endorsed by or maintained by T3 Tools, Inc.*

Runs the [T3 Code](https://github.com/pingdotgg/t3code) control plane for your workspace and opens T3's own web UI in VS Code's integrated browser. Every agent T3 supports (Claude Code, Codex, Cursor, OpenCode, Grok Build, ACP agents…) works here without extra code.

## Build and run

```powershell
npm install
```

Then press **F5** in VS Code. A second VS Code window (Extension Development Host) opens with the extension loaded. Open a project folder there, then run **Skírnir: Open** from the Command Palette or click **Skírnir** in the status bar.

`npm run lint` checks the code with ESLint, and `npm test` compiles it and runs the tests in `test/`. Packaging runs both first and stops on any error.

To install it in your normal VS Code:

```powershell
npm run package
code --install-extension skirnir-0.4.12.vsix
```

## Chat tab

Skírnir has a tab in the secondary side bar, beside the other AI chats. Type in the box to start a thread, choosing its model and access (**Supervised** unless you change it), or choose one of the open folder's threads to read it as it is written, reply, stop a run, answer what the agent asks to do (**Approve** once, **Allow this session** or **Deny**, or the choices T3 offers for that request), and answer its questions: pick one or several options, or type your own. A reply sent while the agent is working is queued. The pickers under the box show the thread's model and access, and the model's own settings such as reasoning effort or fast mode; a change applies to its next turn, and they are locked while the agent works.

While the tab is hidden, a count on it and a notification with **Open Chat** tell you when a thread of this folder is waiting for an approval or an answer.

Click **Connect** once. Skírnir pairs with T3 asking for two permissions only: read threads, and operate threads. Operating includes approving, and Skírnir approves only when you click. The connection lasts 30 days. **Skírnir: Disconnect Chat** forgets it in VS Code; to revoke it, use T3's **Settings → Sharing & access**. With `skirnir.serverUrl` set, Connect asks you to paste a pairing link.

The tab uses the interface of T3's own app, which isn't documented. A T3 update can break it; the threads view and T3's page keep working if it does.

**＋ File** attaches files to the next message (images up to 10 MB, others up to 50 MB), and **＋ Selection** quotes the code selected in the editor, with its file and line numbers. **Add to Skírnir Chat** on the editor and explorer right-click menus does the same. Attachments wait above the box until you send or remove them.

You can also paste an image into the message box, or drop one on the chat (PNG, JPEG, GIF or WebP, up to 10 MB). To drag one from VS Code's Explorer, hold Shift while dropping it.

## Threads view

The activity bar icon lists the open folder's threads. If T3 is already running, such as the desktop app, Skírnir connects to it by itself; **Start T3** only appears when nothing is running. From there you can start a thread, reply, stop a run, answer the agent's questions and read the latest messages. You can also right-click selected code or a file and choose **Skírnir: Send to Skírnir Thread**.

Click **Sign In** once. T3 asks which access to give and preselects **Read only**:

- Pick **Supervised** or higher to start and reply to threads.
- The level you pick is the most a thread started from VS Code may do, and T3 refuses replies to threads that run with more.
- Sign-in lasts 30 days. Revoke it in T3 under **Settings → Sharing & access**.

T3's MCP interface, which this view uses, can't approve a command or file change. A bell marks such a thread; approve it in the chat tab, or use **Answer or Approve** to open it in T3's page.

## Commands

| Command | What it does |
|---|---|
| Skírnir: Open | Starts T3 if needed and opens its UI beside your editor |
| Skírnir: Pair Browser Again | Logs the browser in again, if T3 shows its pairing screen |
| Skírnir: Start / Stop / Restart Server | Manage the server for this workspace |
| Skírnir: Open in External Browser | Same UI in your normal browser |
| Skírnir: Disconnect Chat | Forgets the chat tab's connection |
| Skírnir: Show Server Output | T3's log. It contains login tokens, so don't share it |

## Settings

If you leave the three commands at their defaults and an installed `t3` exists (`~/.t3/bin/t3` from the desktop app, or `~/.local/bin/t3` from the macOS and Linux installer), the extension uses it instead of `npx`. That needs no Node.js and matches your installed T3.

| Setting | Default | Notes |
|---|---|---|
| `skirnir.command` | `npx -y t3@latest serve` | Use `t3 serve` after installing the CLI (`irm https://t3.codes/install.ps1 \| iex`) for faster starts |
| `skirnir.pairCommand` | `npx -y t3@latest pair` | Use `t3 pair` if you changed `skirnir.command` to `t3 serve` |
| `skirnir.addWorkspaceProject` | `true` | Adds the open folder as a T3 project when the server starts, or when you open the threads view or T3 with a server already running. Not used with `skirnir.serverUrl`. A project you remove in T3 comes back the next time unless you turn this off |
| `skirnir.projectCommand` | `npx -y t3@latest project add` | Use `t3 project add` if you changed `skirnir.command` to `t3 serve` |
| `skirnir.passWorkspaceFolder` | `false` | Appends the folder path to the command, as the working folder for agent sessions |
| `skirnir.serverUrl` | empty | Use a server you already run (e.g. `t3 up`) instead of starting one. Accepts a pairing link |
| `skirnir.autoStart` | `false` | Start T3 when a workspace opens |
| `skirnir.keepServerRunning` | `false` | Leave T3 running after VS Code closes (for phone access). **Stop Server** can't stop it from a later window; end its process |
| `skirnir.startupTimeoutSeconds` | `120` | First npx run downloads T3 |

## How it works

0. If a T3 server is already running, such as the desktop app's, the extension uses it and starts nothing.
1. Otherwise `server.ts` runs `skirnir.command` in the workspace folder and waits for T3's `Pairing URL:` line.
2. `browser.ts` opens that one-time link the first time, which logs the browser in. After that it opens the plain address.
3. The threads view talks to the same server through T3's documented MCP interface (`mcp.ts`, `threads.ts`).
4. The chat tab follows threads over the WebSocket T3's own app uses (`live.ts`, `chat.ts`, `media/chat.js`).
5. Once you start T3, open it, or open the threads view, it adds the first workspace folder with `skirnir.projectCommand`.
6. Closing VS Code kills the process tree of a server the extension started (`taskkill /T` on Windows).

## Limitations

- **T3's full page is a browser tab.** T3 forbids it from being embedded in a frame, so it opens beside your editor. The chat tab is Skírnir's own and covers less.
- **VS Code 1.106 or newer** is needed for the chat tab.
- **Threads view updates** every 5 seconds while it is visible. It shows the 30 newest threads, and the first folder of a multi-folder workspace.
- **Integrated browser.** The extension opens it with a command that isn't part of the VS Code extension API. If the command is missing, T3 opens in your normal browser.
- **Desktop app says "This T3 home is unavailable"?** The extension's own server is running, and only one server can use T3's data. Run **Skírnir: Stop Server**, open the app, then click **Skírnir** again. Opening the app first avoids this.
- **Pairing screen?** The login expired or was cleared. Run **Skírnir: Pair Browser Again**. If `skirnir.serverUrl` points at another machine, paste a new pairing link from that machine into the setting instead.
