# Changelog

All notable changes to Skírnir.

## 0.37.0 — 2026-12-14

- `skirnir.chatPlacement` `auto` now always opens the chat view, in every editor. The editor-tab default for Cursor and Grok Build (0.36.0) is gone, so the editor area stays free of panels; `editor` and the **Open Chat in Editor** command remain for those who want a tab.
- The Skírnir output says where the chat opened and why ("Chat: opening the chat view (chatPlacement is auto).").

## 0.36.0 — 2026-12-13

- Setting `skirnir.chatPlacement` (`auto`, `view`, `editor`) says where the chat opens when you click a thread, start a new one or a thread needs you. `auto` opens an editor tab in Cursor and Grok Build, which keep the secondary side bar for their own agent and show the chat in a narrow Explorer pane, and the chat view in other editors. `view` and `editor` force one or the other.

## 0.35.0 — 2026-12-13

- In an editor that refuses views in the secondary side bar (Grok Build keeps it for its own agent and logs "View containers cannot be contributed to the Secondary Side Bar"), the chat now lives in the bottom panel, next to Problems and Terminal. Skírnir finds this out by checking whether the side bar view exists, not by the editor's name, which Grok Build still reports as Cursor. VS Code and VSCodium are unchanged. **Open Chat in Editor** still works everywhere.

## 0.34.0 — 2026-12-13

- Clicking a thread in the thread list opens it in the chat (side bar, or an editor tab where the editor has no side bar), where you can reply, stop and approve. The read-only text of its messages is still there: right-click the thread and choose **Show Messages as Text**.

## 0.33.0 — 2026-12-13

- **New Thread** in the thread list (the + button, the empty list's link and **Skírnir: New Thread**) now opens the chat on a new thread, in the side bar or, where the editor has none, as an editor tab. Before, it only asked for the message in a box at the top and the chat stayed closed, so in VSCodium you had to open the secondary side bar yourself. Starting a thread about selected code or a file (**Send to Skírnir Thread**) still asks in the box.

## 0.32.0 — 2026-12-13

- Sign In logs the editor's browser in to T3 first, every time. Before, it did so only the first time, and when the browser had lost its login (seen in VSCodium) the approval page asked for a sign-in code and kept **Approve** disabled until one was typed.

## 0.31.0 — 2026-12-13

- The Skírnir output channel starts with a line naming the editor (its name, URI scheme, host and the VS Code version it is built on), to tell forks apart.

## 0.30.0 — 2026-12-13

- Skírnir now loads in a folder you have not trusted (or a window with no folder) instead of being switched off with no explanation. There it ignores the folder's own values for the settings that run a command or choose the server, and uses yours; the thread list says so and offers **Trust this folder**. The README tells you to open and trust a folder first.

## 0.29.0 — 2026-12-13

- The chat can open as an editor tab: **Skírnir: Open Chat in Editor**, also a button in the thread list's title bar. Editors that ignore the secondary side bar (Grok's editor is one) never got the Chat view, only the read-only thread list. There, the chat tab also opens when you click a thread and when a thread needs you.

## 0.28.0 — 2026-12-13

- Signing in to the thread list works in VSCodium (and any editor whose built-in browser pauses while a notification shows): the wait for approval is now a status bar item (click it to cancel) instead of a notification, so the **Approve** button in the T3 tab can be clicked. Starting Sign In again cancels the earlier wait.

## 0.27.0 — 2026-12-13

- Code blocks in answers are coloured: keywords, strings, numbers, comments, constants, types and function calls, for JavaScript and TypeScript, Python, shell, Java/Kotlin/C#, C and C++, Go, Rust, Swift, SQL, JSON, YAML/TOML, CSS, HTML/XML and diffs. Code with no language, or in another one, stays plain, as does a block over 20,000 characters. VS Code does not give web views the editor's token colours, so the colours are the theme's nearest ones (the ones it uses for strings, numbers, keywords and types in the debugger and symbol icons); they follow the theme but will not match the editor exactly.

## 0.26.0 — 2026-12-13

- The message box is one rounded box, as in other chat views: the text, attachments, a **+** (files) and a selection button, **Stop**/**Steer** while the agent works, and a round send button (its tooltip says whether it starts, queues or sends). The box takes the focus colour while you type.
- The pickers (model, mode, where, access and the model's own settings) are outlined pills under the box and pack side by side instead of each stretching across a row. The new-thread box goes from four rows of filled lists to two.

## 0.25.0 — 2026-12-13

- The chat looks more like the rest of VS Code: only the main action of a place (Send/Queue, Connect, Allow) is a filled button, the others are toolbar buttons with a hover highlight; the buttons use VS Code's own icons (codicons) instead of text symbols; your messages sit in a soft bubble; the message box has a separator above it; high contrast themes get explicit borders; and motion is off when the system asks for less. Colours already followed the theme and still do.

## 0.24.0 — 2026-12-13

- **Add a folder as a project…** in the thread list (and as the command **Skírnir: Add Folder as T3 Project…**) makes any folder a T3 project over the chat's own connection, so it also works with `skirnir.serverUrl`. Its threads then show under the thread list's folder menu. A folder that is already a project, or missing, is refused with a message.
- The daily T3 check also adds a project.

## 0.23.0 — 2026-12-13

- Typing **@** also suggests your threads, by title. A mentioned thread goes with the message as a reference, as in T3's own message box, so the agent can read it. Files still go in as plain `@path` text.
- The daily T3 check also sends a message with a thread mention.

## 0.22.0 — 2026-12-13

- Threads in the list can be **forked** (⑂): the new thread continues from the latest finished turn of the old one, or starts as a **side chat**, which T3 can merge back. The new thread opens at once. T3 only forks from a finished turn, so a thread that has not finished one can only be a side chat; otherwise a message says so.
- The daily T3 check also covers forking.

## 0.21.0 — 2026-12-13

- Starting a thread in a Git folder offers where it works: **In the folder** (as before) or **New worktree from** a branch, so the agent gets its own copy and the folder is left alone. T3 makes the worktree under its own folder. The choice is shown only while starting a thread. Other folders and folders that are no repository start in the folder, as before.
- The daily T3 check also starts a thread in the folder and in a worktree.

## 0.20.0 — 2026-12-13

- Typing **@** in the message box suggests files of the folder in use (names first, then paths; `node_modules`, `.git` and build folders left out). Choosing one writes `@path` into the message as plain text. Threads and pull requests are not offered yet.

## 0.19.0 — 2026-12-13

- Messages queued while the agent works are listed above the message box, each with ✎ edit, ▶ send now and ✕ remove. They no longer also appear in the thread itself. After Stop, T3 holds the queue; **Resume queue** lets it go on.
- The daily T3 check also covers the queue's commands.

## 0.18.0 — 2026-12-12

- A line like “Changed src/a.ts +3 −1” in a thread can be clicked to see what the agent changed in VS Code's own diff editor. It uses the diff, or the text before and after, that T3 sends with the change; if T3 sent neither, a message says so. Only the changed parts are shown, not the whole file.

## 0.17.0 — 2026-12-12

- A long thread shows its newest 200 items, as before, and now says how many earlier ones are not shown, with **Show more** for another 200 and **Open in T3**. The page keeps your place when earlier items appear above it. Going to another thread starts at 200 again.

## 0.16.0 — 2026-12-12

- Threads in the list can be **settled** (✓, put away as finished; ↺ reopens it) and **snoozed** (☾, for an hour, three hours, tomorrow morning, next Monday or indefinitely; ☀ wakes it now). Snoozed and settled threads move to their own headings under the rest, as in T3's own list.
- The daily T3 check also covers settling and snoozing.

## 0.15.0 — 2026-12-12

- The message box completes T3's commands and skills. Type `/` at the start of a message for the agent's slash commands (such as `/compact`), or `$` anywhere for its skills. Arrow keys move, Enter or Tab take the choice, Escape closes the list. The list follows the model chosen, and an agent that offers neither shows nothing.
- The daily T3 check also covers the lists of commands and skills.

## 0.14.0 — 2026-12-12

- **Build** or **Plan**: a new list next to the model and access lists chooses whether the agent does the work or only proposes a plan to approve first. It is offered for agents that have a Plan mode, on a new thread and on an open one when the agent is idle, and a new thread starts in the mode you used last.
- The daily T3 check also covers switching the mode.

## 0.13.0 — 2026-12-12

- In a workspace with several folders, the chat tab, the Threads view, new threads and the server now follow the folder of the file you are editing, instead of always the first folder. Looking at something that is in no folder (a terminal, settings) keeps the last one. The thread list names the folder it calls "this folder".

## 0.12.0 — 2026-12-12

- **Skírnir: Report a Problem** opens a new bug report on GitHub with the Skírnir, T3, editor and system versions already filled in, and nothing else: no paths, links or tokens. It is also a button when the chat can't reach T3.

## 0.11.0 — 2026-12-12

- A drop-down in the chat header chooses how much of the agent's activity shows: **Show all activity**, **Hide successful calls**, **Hide all calls**, or **Zen**, which also hides the agent's thinking and all but the last reply of each turn. Approvals, questions, notices and failed calls always show. The choice is kept while the tab is open, and nothing is deleted: choose **Show all** to see it again.

## 0.10.0 — 2026-12-12

- While the agent works, **Steer** (or Ctrl+Enter, Cmd+Enter on a Mac) adds your message to the turn that is running. **Queue** (Enter) still holds it for after the turn. T3 may queue a steered message anyway when the agent can't take it mid-turn.
- The daily T3 check also covers steering.

## 0.9.0 — 2026-12-12

- The thread list has a drop-down in place of the **Show other folders** button: **This folder**, **All projects**, or any one other folder, each with its thread count and how many wait for you. The choice is kept while the tab is open. Folders that share a name are shown with the folder above them.
- Each other folder now contributes up to its 100 newest threads, not 100 in all.

## 0.8.0 — 2026-12-12

- The thread list can show the threads of other folders: **Show other folders** in the list adds them under a heading for each folder. Open one, reply to it, answer its questions, pin, rename or archive it from the chat tab. The search also matches folder names there.
- A thread waiting for you in another folder now counts on the tab and gets a notification, as in this folder. The list shows how many wait.
- The daily T3 check also covers threads in a second folder.

## 0.7.1 — 2026-12-12

- No change to the extension. The first release published to Open VSX, for Cursor, VSCodium and similar editors, which have not been tested yet.

## 0.7.0 — 2026-12-12

- Free T3 for the desktop app from Skírnir itself: **⏏** in the chat tab, a button in the Threads view, or **Skírnir: Stop Server**. No restart of VS Code is needed.
- If agents are still working, Skírnir says how many and asks first, because stopping T3 ends their runs.
- A server Skírnir started and left running (`skirnir.keepServerRunning`) can now be stopped from a later window. A server it didn't start is still left alone, and the message says what to do.
- Afterwards Skírnir connects to the desktop app by itself, and starts no server unasked.

## 0.6.1 — 2026-12-12

- New icon: the Skírnir emblem.

## 0.6.0 — 2026-12-12

- The chat tab's header shows the open thread's title, with a list of this folder's threads: pinned ones first, then newest first, each with how long ago it was active, and a search box.
- Pin or unpin a thread (T3's own pinning), rename it, or archive it from the list.
- A thread that waits for you is marked in the list, and the list button turns amber when one does.
- The daily T3 check now also pins, renames and archives a thread, so a T3 update that breaks these is noticed.

## 0.5.0 — 2026-12-11

First version prepared for the Visual Studio Marketplace, as a preview.

- Published by `bifrost-software`. If you installed an earlier `.vsix`, uninstall it first, then connect and sign in again.
- When the chat can't reach T3, it offers **Open T3's Page** beside **Try Again**.
- Declared unsupported in untrusted and virtual workspaces.
- Added an icon, screenshots and a statement of what has been tested.
- A daily check tells us when a T3 release changes the interface the chat uses.

## 0.4.12 — 2026-12-10

- Added tests, and split the chat's code by responsibility.

## 0.4.11 — 2026-12-10

- Answers show headings, lists, tables and quotes.
- Many "needs a sign-in" notices fold into one line.

## 0.4.10 — 2026-12-10

- Approval requests offer T3's choices, such as **Allow this session**.

## 0.4.9 — 2026-12-10

- Fixed: **Open in T3** waits for the server before opening a thread.

## 0.4.8 — 2026-12-10

- Code cleanup, with no new features.

## 0.4.7 — 2026-12-10

- Paste or drop images in the chat tab.

## 0.4.6 — 2026-12-10

- Data from T3 is checked before use.

## 0.4.5 — 2026-12-10

- Choose a model's settings, such as reasoning effort, in the chat tab.

## 0.4.4 — 2026-12-10

- A count and a notification show a waiting agent while the chat tab is hidden.

## 0.4.3 — 2026-12-10

- Answer the agent's questions in the chat tab.

## 0.4.2 — 2026-12-10

- Attach files and selected code in the chat tab.

## 0.4.1 — 2026-12-10

- Change an open thread's model and access in the chat tab.

## 0.4.0 — 2026-12-10

- New chat tab in the secondary side bar.

## 0.3.9 — 2026-12-10

- Fixed: sign in when the forwarded port differs from the server's.

## 0.3.8 — 2026-12-10

- Finds the `t3` of the Linux installer, and keeps the sign-in when the port changes.

## 0.3.7 — 2026-12-10

- Says why **Stop Server** can't stop a server Skírnir didn't start.

## 0.3.6 — 2026-12-10

- Says what to do when T3 refuses for lack of access.

## 0.3.5 — 2026-12-10

- Connects to a running T3 server without a click.

## 0.3.1 to 0.3.4 — 2026-12-10

- Clearer send menu entry, and open questions shown on finished threads.

## 0.3.0 — 2026-12-10

- New Threads view. Renamed to Skírnir.

## 0.2.2 — 2026-12-10

- Uses an already running T3 server before starting one.

## 0.2.1 — 2026-12-09

- Uses the installed `t3` when `npx` isn't available.

## 0.2.0 — 2026-12-09

- First version: runs T3 for the workspace and opens its page in VS Code.
