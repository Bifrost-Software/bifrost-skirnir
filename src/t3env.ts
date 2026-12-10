// Which T3 server and which folder: shared by the chat and the Threads view.
// No VS Code imports, so it can be run and tested with plain Node.
import { record, text as textOf } from './guards';

/** The name a server gives its T3 environment, if it says. */
export async function environmentId(base: string | undefined): Promise<string | undefined> {
  const response = await fetch(new URL('/.well-known/t3/environment', base), { signal: AbortSignal.timeout(3000) });
  return textOf(record(await response.json()).environmentId);
}

/**
 * What a server is known by. A server on this machine can come back on another port, so it is known
 * by its T3 environment instead. A server elsewhere stays tied to its address.
 */
export async function serverKey(base: string): Promise<string> {
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(new URL(base).hostname)) {
    return base;
  }
  const id = await environmentId(base);
  return id ? `env:${id}` : base;
}

export function samePath(a: string, b: string): boolean {
  const normal = (p: string) => {
    const trimmed = p.replace(/\\/g, '/').replace(/\/+$/, '');
    return process.platform === 'win32' ? trimmed.toLowerCase() : trimmed;
  };
  return normal(a) === normal(b);
}
