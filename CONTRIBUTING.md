# Working on Skírnir

## Issues and feedback

Bugs and feature requests come in as GitHub issues, through the forms in `.github/ISSUE_TEMPLATE`. Jira (project EXT) is the private backlog. When an issue is accepted, create the Jira item with the same summary, put the issue's link in its description, and comment on the issue with the item's key. Close the issue when the release that fixes it is out, and say which version.

Security problems are reported privately: see [SECURITY.md](SECURITY.md).

## Making a change

`main` is the default branch and is protected. Work on a branch named after its item (`EXT-28-thread-list`), start commit messages with that key, and open a pull request into `main`. It can be merged, squashed or rebased, once **CI / passed** is green.

## Build and run

```powershell
npm install
```

Then press **F5** in VS Code. A second VS Code window (Extension Development Host) opens with the extension loaded. Open a project folder there, then run **Skírnir: Open** from the Command Palette or click **Skírnir** in the status bar.

## Checks

| Command | What it does |
|---|---|
| `npm run lint` | ESLint |
| `npm test` | Compiles and runs the tests in `test/` |
| `npm run test:vscode` | Runs `test-vscode/` inside a real VS Code with a throwaway two-folder workspace and an empty T3 home, so it touches none of your T3 data. It downloads VS Code once into `.vscode-test`; set `VSCODE_EXECUTABLE_PATH` to use an installed one. A window opens for a few seconds. CI runs it on all three systems |
| `npm run compile && node scripts/t3-compat.js [version]` | Starts a throwaway T3 server and checks that the chat's interface still works. Defaults to `latest`; `nightly` works too |

Packaging runs lint and tests first and stops on any error:

```powershell
npm run package
code --install-extension skirnir-0.5.0.vsix
```

## How it works

0. If a T3 server is already running, such as the desktop app's, the extension uses it and starts nothing.
1. Otherwise `server.ts` runs `skirnir.command` in the workspace folder and waits for T3's `Pairing URL:` line.
2. `browser.ts` opens that one-time link the first time, which logs the browser in. After that it opens the plain address.
3. The Threads view talks to the same server through T3's documented MCP interface (`mcp.ts`, `threads.ts`).
4. The chat tab follows threads over the WebSocket T3's own app uses (`live.ts`, `chat.ts`, `media/chat.js`).
5. Once you start T3, open it, or open the Threads view, it adds the first workspace folder with `skirnir.projectCommand`.
6. Closing VS Code kills the process tree of a server the extension started (`taskkill /T` on Windows).

## When T3 changes its interface

The **T3 compatibility** workflow runs `scripts/t3-compat.js` every day against T3's latest and nightly releases. A failing nightly is the early warning. Everything that depends on the undocumented interface is in `src/live.ts`.

## Releasing

See [RELEASING.md](RELEASING.md).
