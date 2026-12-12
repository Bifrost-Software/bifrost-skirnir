// Finding and running the `t3` command.
import * as vscode from 'vscode';
import { execFile, ChildProcess } from 'child_process';
import { existsSync } from 'fs';
import { homedir } from 'os';
import { currentFolder } from './folder';
import { join } from 'path';

/**
 * The command from a setting. Left at its default, an installed `t3` is preferred: it needs no
 * Node.js on PATH and matches the installed app.
 */
export function t3Command(cfg: vscode.WorkspaceConfiguration, setting: string, subcommand: string): string {
  const fallback = `npx -y t3@latest ${subcommand}`;
  const configured = cfg.get<string>(setting, fallback).trim();
  if (configured !== fallback) {
    return configured;
  }
  const installed = installedT3();
  return installed ? `${quote(installed)} ${subcommand}` : configured;
}

function installedT3(): string | undefined {
  const home = homedir();
  if (process.platform === 'win32') {
    const t3 = join(home, '.t3', 'bin', 't3.cmd');
    return existsSync(t3) ? t3 : undefined;
  }
  // The macOS and Linux installer puts the command in ~/.local/bin and the program under ~/.t3/runtime.
  // Without the latter, a `t3` there is some other program.
  const places = [join(home, '.t3', 'bin', 't3')];
  if (existsSync(join(home, '.t3', 'runtime'))) {
    places.push(join(home, '.local', 'bin', 't3'));
  }
  return places.find((t3) => existsSync(t3));
}

export function workspaceFolder(): string | undefined {
  return currentFolder();
}

/** Quotes a path for the shell. In POSIX double quotes, "$(…)" in a folder name would run. */
export function quote(path: string): string {
  return process.platform === 'win32' ? `"${path}"` : `'${path.replace(/'/g, `'\\''`)}'`;
}

export function childEnv(): NodeJS.ProcessEnv {
  return { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' };
}

/** Ends a process started through a shell, along with everything it started. */
export function killTree(proc: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    const { pid } = proc;
    if (pid === undefined) {
      // It never started.
      resolve();
      return;
    }
    const done = (): void => resolve();
    proc.once('exit', done);
    setTimeout(done, 5000);
    try {
      signalTree(pid);
    } catch {
      try {
        proc.kill();
      } catch {
        /* already gone */
      }
    }
  });
}

/** Ends a server we didn't start in this window, with what it started. Only for one we remember starting. */
export function killPid(pid: number): void {
  if (process.platform === 'win32') {
    execFile('taskkill', ['/pid', String(pid), '/T', '/F'], () => undefined);
  } else {
    process.kill(pid, 'SIGTERM');
  }
}

function signalTree(pid: number): void {
  if (process.platform === 'win32') {
    // shell:true on Windows means cmd.exe -> npx -> node -> t3.exe; /T kills the whole tree.
    execFile('taskkill', ['/pid', String(pid), '/T', '/F'], () => undefined);
  } else {
    process.kill(-pid, 'SIGTERM');
  }
}
