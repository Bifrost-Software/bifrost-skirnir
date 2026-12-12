// What T3 records about the server that is running, in its data folder.
// No VS Code imports, so it can be run and tested with plain Node.
import { readFileSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';
import { parseJson, record, text as textOf } from './guards';

export interface RuntimeInfo {
  readonly origin: string;
  readonly pid: number;
  /** Tells two servers with the same process number apart. */
  readonly startedAt: string;
}

/** The running server as T3 wrote it down, or nothing when there is no usable record. */
export function readRuntime(home: string = process.env.T3CODE_HOME?.trim() || join(homedir(), '.t3')): RuntimeInfo | undefined {
  try {
    const found = record(parseJson(readFileSync(join(home, 'userdata', 'server-runtime.json'), 'utf8')));
    const origin = textOf(found.origin);
    const startedAt = textOf(found.startedAt);
    const { pid } = found;
    return origin && startedAt && typeof pid === 'number' && Number.isInteger(pid) && pid > 0
      ? { origin, pid, startedAt }
      : undefined;
  } catch {
    return undefined;
  }
}

/** Whether the server T3 describes is the one we remembered starting. */
export function isRemembered(running: RuntimeInfo | undefined, remembered: unknown): boolean {
  const known = record(remembered);
  return Boolean(running && known.pid === running.pid && known.startedAt === running.startedAt);
}

/** The version of the running server, as T3 wrote it down. Nothing when no local server says. */
export function readServerVersion(home: string = process.env.T3CODE_HOME?.trim() || join(homedir(), '.t3')): string | undefined {
  try {
    return textOf(record(parseJson(readFileSync(join(home, 'userdata', 'server-runtime.json'), 'utf8'))).serverVersion);
  } catch {
    return undefined;
  }
}
