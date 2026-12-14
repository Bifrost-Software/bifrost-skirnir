# Skírnir

**Chat with your [T3 Code](https://github.com/pingdotgg/t3code) agents without leaving VS Code.**

*An unofficial companion for T3 Code. Not affiliated with, endorsed by or maintained by T3 Tools, Inc.*

![Skírnir's chat tab beside the editor, with an agent asking to run a command](images/approval.png)

Start a thread, watch it being written, and decide what the agent may do: approve it once, allow it for the session, or deny it. Your threads are listed in the activity bar, and T3's own page is one click away.

> **Preview.** Skírnir is tested on Windows with Claude Code and Codex. See [What has been tested](#what-has-been-tested).

## Getting started

1. Have an agent ready in T3 Code, such as Claude Code or Codex, installed and signed in.
2. Have T3 Code itself: the desktop app or the `t3` command. Without either, Skírnir runs `npx -y t3@latest serve`, which needs [Node.js](https://nodejs.org) and downloads T3 from npm.
3. Open a project folder in VS Code and open the **Skírnir** tab in the secondary side bar (`Ctrl+Alt+B` shows that bar). An editor that refuses views in the secondary side bar (Grok Build keeps it for its own agent) shows the chat in the bottom panel instead, next to Problems and Terminal. **Skírnir: Open Chat in Editor** (or the chat button in the thread list's title bar) opens it as an editor tab in any editor.
4. Click **Start T3** if it is offered, then **Connect**.

Open a folder first. A window with no folder, or a folder you have not trusted, is in Restricted Mode (see **Privacy and security**): the editor shows a banner, and Skírnir then ignores the folder's own Skírnir settings.

If your editor does not offer the newest version yet, there are two usual reasons. Editors hold a new version back for a while before they install or offer it (settings `extensions.autoUpdateDelay`, and in VSCodium also `extensions.minReleaseAge`; setting them to `0` turns the wait off for all your extensions). And editors other than VS Code read their own copy of the extension list: Grok Build uses Cursor's gallery, which copies Open VSX and can run hours or more behind. Either way, download `skirnir-<version>.vsix` from the [GitHub releases](https://github.com/Bifrost-Software/bifrost-skirnir/releases) and run **Extensions: Install from VSIX…** from the Command Palette. Reload the window afterwards. Every release has the file attached.

## Chat tab

<img src="images/answer.png" alt="An agent's answer in the chat tab" width="298" align="right">

- Start a thread, choosing its model and access. Access is **Supervised** unless you change it.
- Switch threads from the header: its title, **☰** for this folder's threads (pinned first, newest first, with a search box), **☆** to pin, **＋** for a new one. In the list you can also rename, snooze, settle and archive a thread; snoozed and settled ones sit under their own headings. A drop-down above the list picks **This folder**, **All projects**, or a single other folder, with how many of its threads wait for you: open one, reply, answer its questions. Your choice is kept while the tab is open. A thread waiting for you is marked, in any folder.
- Add another folder as a T3 project from the thread list, without leaving VS Code.
- Fork a thread from the list (⑂), from its latest finished turn or as a side chat.
- In a Git folder, a new thread can work in the folder or in a worktree of its own made from a branch.
- Type `@` in the message box to add a file of the folder by its path, or a thread by its title, which goes along as a reference the agent can read.
- Queued messages are listed above the message box, where they can be edited, sent now or removed, and a queue held by Stop can be resumed.
- Click a changed file in a thread to see the agent's change in VS Code's diff editor.
- Read a thread as it is written, reply, or stop a run. A reply sent while the agent works is queued (**Queue**); **Steer** (or Ctrl+Enter) adds it to the turn that is running instead.
- Choose how much of the agent's activity to show, from the drop-down in the header: everything, without successful commands and tool calls, without any, or **Zen** (only your messages and each turn's last reply). Approvals, questions and failures always show.
- Answer approval requests: **Approve**, **Allow this session**, **Deny**, or the choices T3 offers for that request.
- Answer the agent's questions: pick one or several options, or type your own.
- Choose **Build** or **Plan** (for agents that have a Plan mode), and change the model, its settings (such as reasoning effort or fast mode) and the access for the next turn.
- Type `/` at the start of a message for the agent's commands (such as `/compact`), or `$` for its skills; what is offered follows the model chosen.
- Attach files (**＋ File**), quote the selected code (**＋ Selection**), or paste or drop an image.

While the tab is hidden, a count on it and a notification tell you when a thread, in this folder or another, is waiting for you.

**Connect** asks T3 for two permissions only: read threads, and operate threads. Operating includes approving, and Skírnir approves only when you click. The connection lasts 30 days. **Skírnir: Disconnect Chat** forgets it in VS Code; to revoke it, use T3's **Settings → Sharing & access**.

Attachments can be up to 10 MB for images (PNG, JPEG, GIF or WebP when pasted or dropped) and 50 MB for other files. To drag an image from VS Code's Explorer, hold Shift while dropping it.

<br clear="right">

## Threads view

![The open folder's threads in the activity bar](images/threads.png)

The activity bar icon lists the open folder's threads. If T3 is already running, such as the desktop app, Skírnir connects to it by itself. Clicking a thread opens it in the chat; right-click it and choose **Show Messages as Text** for a read-only copy of the latest messages. You can start a thread, reply, stop a run, answer questions, or right-click code or a file and choose **Skírnir: Send to Skírnir Thread**.

Click **Sign In** once. T3 asks for a sign-in code, which you get in T3 under **Settings → Sharing & access** or with `t3 auth pairing create`, and for the access to give. It preselects **Read only**:

- Pick **Supervised** or higher to start and reply to threads.
- The level you pick is the most a thread started from this view may do, and T3 refuses replies to threads that run with more.
- Sign-in lasts 30 days. Revoke it in T3 under **Settings → Sharing & access**.

This view can't approve a command or file change. A bell marks such a thread: approve it in the chat tab, or use **Answer or Approve** to open it in T3's page.

## When T3 updates

The chat tab uses the same interface as T3's own app. T3 doesn't document it, so **a T3 update can break the chat tab**. If it does:

- The chat says so and offers **Open T3's Page**. That page and the Threads view don't depend on this interface.
- Check for a newer Skírnir, or [report the problem](https://github.com/Bifrost-Software/bifrost-skirnir/issues/new/choose) with your T3 version.

## Feedback

- A bug: run **Skírnir: Report a Problem**, or [open a bug report](https://github.com/Bifrost-Software/bifrost-skirnir/issues/new/choose). It asks for the Skírnir and T3 versions, your editor and what happened; the command fills the versions in for you.
- An idea: open a feature request from the same page. Saying what you are trying to do helps more than naming a solution.
- A security problem: [report it privately](https://github.com/Bifrost-Software/bifrost-skirnir/security/advisories/new), as described in [SECURITY.md](SECURITY.md).

The chat was last tested with T3 **0.1.15**.

## What has been tested

| | Tested | Not tested yet |
|---|---|---|
| System | Windows 11, by hand | macOS, Linux, by hand (see below) |
| Where VS Code runs the code | Local folders | Remote SSH, WSL, Dev Containers (not tried by hand; see below) |
| Agents | Claude Code, Codex | Cursor, OpenCode, Grok Build, ACP agents |
| Editor | VS Code 1.150 (1.106 or newer is required); VSCodium, briefly (sign-in, thread list, the chat in the secondary side bar, New Thread); Grok Build (Cursor under its new name, VS Code 1.147), briefly (thread list, the chat in an Explorer pane) | Older releases, other forks |

VSCodium and Grok Build were tried by hand for the sign-in, the lists and the chat opening, not with a full agent run. Both read their own copy of the extension list, which can lag behind a release (see **Getting started**).

On macOS and Linux nobody has used Skírnir by hand yet. What does run there, on every change: the build, the lint, the unit tests, the extension started inside a real VS Code (its commands, views and the folder it follows), and ending a server the way Skírnir does, with what it started. The check against T3's own interface runs daily on Linux. Not covered there: the integrated browser command, T3's installer paths (`~/.local/bin/t3`) and a real agent session. If you try it, [tell us what you find](https://github.com/Bifrost-Software/bifrost-skirnir/issues/new/choose).

### Remote SSH, WSL and Dev Containers

Nobody has tried these by hand yet, so this is what the design implies, not what has been seen. Skírnir runs where your files are, so in a remote window it runs on the remote side:

- It starts its own T3 server there, with the remote's own T3 data. That is not the T3 desktop app on your own computer, so threads you made in the desktop app don't appear.
- The remote needs Node and `npx` (or an installed `t3`), because the default command is `npx -y t3@latest`. Check this first if the server doesn't start. In WSL, make sure `npx` is the Linux one and not a Windows one reached through `/mnt/c`.
- **Skírnir: Open T3** sends the server's port through VS Code's port forwarding, so the page opens in your local browser. This is the one part written for remote windows.
- To use a server you run yourself, set `skirnir.serverUrl` to an address the remote side can reach (for example one you forward there with `ssh -R`), with a pairing link from `t3 pair`.

If you try one of these, [tell us what happened](https://github.com/Bifrost-Software/bifrost-skirnir/issues/new/choose).

"Not tested" means just that: it may well work. Virtual workspaces are not supported.

## Privacy and security

- Skírnir has no telemetry. It connects to your T3 server: the one it starts or finds on this computer, or the one in `skirnir.serverUrl`.
- What you send in a thread goes to that server, and from there to the agent you chose, under that provider's terms.
- Sign-ins are kept in VS Code's secret storage.
- T3's server log contains login tokens, so don't share the output of **Skírnir: Show Server Output**.
- In a folder you have not trusted (Restricted Mode) Skírnir still loads, but ignores that folder's values for the settings that run a command or choose the server (`command`, `pairCommand`, `projectCommand`, `passWorkspaceFolder`, `addWorkspaceProject`, `serverUrl`, `autoStart`) and uses yours, because a folder's settings could otherwise change the command it runs. Trust the folder to use its own values.

## Commands

| Command | What it does |
|---|---|
| Skírnir: Open | Starts T3 if needed and opens its page beside your editor |
| Skírnir: Pair Browser Again | Logs the browser in again, if T3 shows its pairing screen |
| Skírnir: Start / Stop / Restart Server | Manage the server for this workspace. **Stop Server** also has a button in the Threads view and **⏏** in the chat tab: it frees T3 for the desktop app |
| Skírnir: Open in External Browser | T3's page in your normal browser |
| Skírnir: Disconnect Chat | Forgets the chat tab's connection |
| Skírnir: Sign In / Sign Out of Threads View | Manage the Threads view's sign-in |
| Skírnir: Add Folder as T3 Project… | Makes a folder you pick a T3 project, through the chat's connection |
| Skírnir: Show Server Output | T3's log. It contains login tokens |

## Settings

If you leave the three commands at their defaults and an installed `t3` exists (`~/.t3/bin/t3` from the desktop app, or `~/.local/bin/t3` from the macOS and Linux installer), Skírnir uses it instead of `npx`. That needs no Node.js and matches your installed T3.

| Setting | Default | Notes |
|---|---|---|
| `skirnir.command` | `npx -y t3@latest serve` | Use `t3 serve` if you installed the `t3` command yourself, for faster starts |
| `skirnir.pairCommand` | `npx -y t3@latest pair` | Use `t3 pair` if you changed `skirnir.command` to `t3 serve` |
| `skirnir.addWorkspaceProject` | `true` | Adds the open folder as a T3 project. Not used with `skirnir.serverUrl`. A project you remove in T3 comes back the next time unless you turn this off |
| `skirnir.projectCommand` | `npx -y t3@latest project add` | Use `t3 project add` if you changed `skirnir.command` to `t3 serve` |
| `skirnir.passWorkspaceFolder` | `false` | Appends the folder path to the command, as the working folder for agent sessions |
| `skirnir.chatPlacement` | `auto` | Where the chat opens from a thread click, **New Thread** or a waiting thread: `auto` and `view` open the chat view (the side bar, or the Explorer pane or bottom panel where the editor refuses the side bar), `editor` opens an editor tab |
| `skirnir.serverUrl` | empty | Use a server you already run (e.g. `t3 up`) instead of starting one. Accepts a pairing link. **Connect** then asks you to paste one |
| `skirnir.autoStart` | `false` | Start T3 when a workspace opens |
| `skirnir.keepServerRunning` | `false` | Leave T3 running after VS Code closes (for phone access). **Stop Server** still stops one Skírnir started, even from a later window |
| `skirnir.startupTimeoutSeconds` | `120` | The first `npx` run downloads T3 |

## Good to know

- **T3's full page is a browser tab.** T3 forbids embedding it, so it opens beside your editor. The chat tab is Skírnir's own and covers less.
- **Long threads.** The chat shows the newest 200 items of a thread so the page stays quick, and **Show more** adds 200 at a time. It can only show what T3 sends it when the thread opens.
- **The Threads view updates** every 5 seconds while visible. It shows the 30 newest threads of the folder you are working in.
- **Several folders in one workspace.** Skírnir works in the folder of the file you are editing, and stays on the last one while you look at something that is in no folder, such as a terminal or settings. With nothing to go on, it uses the first folder. The chat's thread list says which folder is "this folder", and the Threads view, new threads and the server follow it too.
- **Integrated browser.** Skírnir opens it with a command that isn't part of VS Code's extension API. If the command is missing, T3 opens in your normal browser.
- **Desktop app says "This T3 home is unavailable"?** Skírnir's own server is running, and only one server can use T3's data. Stop it with **⏏** in the chat tab, the plug button in the Threads view, or **Skírnir: Stop Server**. If an agent is still working, Skírnir asks first, because stopping T3 ends its run. Then open the app: Skírnir connects to it by itself and never starts a server again unasked. A server Skírnir didn't start is left alone: quit the desktop app or the other VS Code window that runs it.
- **Pairing screen?** The login expired or was cleared. Run **Skírnir: Pair Browser Again**. If `skirnir.serverUrl` points at another machine, paste a new pairing link from that machine into the setting.

## Licence

[MIT](LICENSE). T3 Code is a product of T3 Tools, Inc.; the names of agents and products belong to their owners.

The icons are VS Code's [Codicons](https://github.com/microsoft/vscode-codicons) (CC-BY-4.0, MIT for the code), included in `media/` with their notice.
