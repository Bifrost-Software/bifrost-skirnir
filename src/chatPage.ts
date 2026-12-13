// The HTML of the chat tab. What it does is in media/chat.js; media/markdown.js draws answers.
import * as vscode from 'vscode';
import { randomBytes } from 'crypto';

/** The bar with the open thread's title and buttons, and the list of threads under it. */
const HEADER = `<header id="bar" hidden>
  <h1 id="title">New thread</h1>
  <select id="activity" aria-label="How much of the agent's activity to show" title="How much of the agent's activity to show"></select>
  <button id="pin" class="quiet" title="Pin this thread" hidden><span class="codicon codicon-star-empty"></span></button>
  <button id="history" class="quiet" title="Threads in this folder" aria-expanded="false"><span class="codicon codicon-history"></span></button>
  <button id="new" class="quiet" title="New thread"><span class="codicon codicon-add"></span></button>
  <button id="open" class="quiet" title="Open in T3"><span class="codicon codicon-link-external"></span></button>
  <button id="handOver" class="quiet" title="Stop the T3 server Skírnir started, to free T3 for the desktop app"><span class="codicon codicon-debug-disconnect"></span></button>
</header>
<section id="threadPanel" hidden>
  <input id="search" type="search" placeholder="Search threads…" aria-label="Search threads">
  <select id="scope" hidden aria-label="Which folders' threads to list"></select>
  <button id="addFolder" class="quiet" title="Make another folder a T3 project"><span class="codicon codicon-new-folder"></span> Add a folder as a project…</button>
  <div id="entries"></div>
</section>`;

/** The message box with what goes with a message, and the buttons that send it. */
const COMPOSER = `<footer id="composer" hidden>
  <div id="working" hidden>Working…</div>
  <div id="queue" hidden></div>
  <div id="suggest" role="listbox" aria-label="Commands and skills" hidden></div>
  <div id="box">
    <div id="chips" hidden></div>
    <textarea id="input" rows="3"></textarea>
    <div class="tools">
      <button id="addFile" class="quiet" title="Attach files" aria-label="Attach files"><span class="codicon codicon-add"></span></button>
      <button id="addSelection" class="quiet" title="Attach the code selected in the editor" aria-label="Attach the selected code"><span class="codicon codicon-selection"></span></button>
      <span class="spacer"></span>
      <button id="stop" class="quiet" hidden title="Stop the agent"><span class="codicon codicon-debug-stop"></span> Stop</button>
      <button id="steer" class="quiet" hidden title="Add this to the turn that is running now, instead of after it (Ctrl+Enter)">Steer</button>
      <button id="send" class="round" title="Send (Enter)" aria-label="Send"><span class="codicon codicon-arrow-up"></span></button>
    </div>
  </div>
  <div id="settings">
    <div id="picker" class="row" hidden>
      <select id="model" aria-label="Model"></select>
      <select id="mode" aria-label="Mode" title="Build does the work; Plan only proposes a plan first" hidden></select>
      <select id="where" aria-label="Where the thread works" title="In the folder itself, or in a worktree of its own made from a branch" hidden></select>
      <select id="access" aria-label="Access" title="What the agent may do without asking"></select>
    </div>
    <div id="options" class="row" hidden></div>
  </div>
</footer>`;

/** The page's scripts, in the order they load: chat.js uses what the others add. */
const SCRIPTS = ['highlight.js', 'markdown.js', 'threadList.js', 'activity.js', 'complete.js', 'chat.js'];

export function chatPage(webview: vscode.Webview, media: vscode.Uri): string {
  const nonce = randomBytes(16).toString('base64');
  const file = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(media, name)).toString();
  // No images, links or outside resources: what an agent writes can't make the page load anything.
  const policy = `default-src 'none'; style-src ${webview.cspSource}; font-src ${webview.cspSource}; script-src 'nonce-${nonce}'`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<link rel="stylesheet" href="${file('codicon.css')}">
<link rel="stylesheet" href="${file('chat.css')}">
</head>
<body>
${HEADER}
<main id="log" aria-live="polite"></main>
<p id="problem" role="alert" hidden></p>
${COMPOSER}
${SCRIPTS.map((name) => `<script nonce="${nonce}" src="${file(name)}"></script>`).join('\n')}
</body>
</html>`;
}
