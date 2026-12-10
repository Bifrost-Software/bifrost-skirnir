// A small client for T3's MCP interface (docs/user/outside-agents.md in the T3 repository).
// No VS Code imports, so it can be run and tested with plain Node.
import { createHash, randomBytes } from 'crypto';
import { createServer, request as httpRequest, ServerResponse } from 'http';
import { request as httpsRequest } from 'https';
import { Guard, parseJson, record, text as textOf } from './guards';

const PROTOCOL = '2025-06-18';
const SIGN_IN_TIMEOUT_MS = 5 * 60 * 1000;

export interface Token {
  readonly accessToken: string;
  readonly expiresAt: number;
}

/** A sign-in as it was stored, or undefined when it isn't one. */
export function parseToken(stored: string): Token | undefined {
  const { accessToken, expiresAt } = record(parseJson(stored));
  return typeof accessToken === 'string' && typeof expiresAt === 'number' ? { accessToken, expiresAt } : undefined;
}

/** The server doesn't accept our token (any more). */
export class SignInRequired extends Error {
  constructor() {
    super('Sign in to T3 to see your threads.');
  }
}

type Answer = { readonly code: string; readonly issuer?: string } | { readonly error: string };

interface Callback {
  /** This machine's address for the answer, such as "http://127.0.0.1:50000/callback". */
  readonly address: string;
  readonly answered: Promise<Answer>;
  readonly close: () => void;
}

/** Listens on this machine for the browser to come back with the answer to this sign-in. */
async function listenForAnswer(state: string, signal?: AbortSignal): Promise<Callback> {
  let settle: (result: Answer) => void;
  const answered = new Promise<Answer>((resolve) => (settle = resolve));
  const listener = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    // Only the answer to our own request counts.
    if (url.pathname !== '/callback' || url.searchParams.get('state') !== state) {
      response.writeHead(404).end();
      return;
    }
    settle(answerIn(url, response));
  });
  await new Promise<void>((resolve, reject) => {
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', resolve);
  });

  const timer = setTimeout(() => settle({ error: 'timed out waiting for approval' }), SIGN_IN_TIMEOUT_MS);
  signal?.addEventListener('abort', () => settle({ error: 'cancelled' }));
  const close = (): void => {
    clearTimeout(timer);
    listener.close();
    listener.closeAllConnections();
  };
  const bound = listener.address();
  if (!bound || typeof bound === 'string') {
    close();
    throw new Error("Sign-in couldn't open a port on this machine.");
  }
  return { address: `http://127.0.0.1:${bound.port}/callback`, answered, close };
}

/** Reads the browser's answer and tells it what happened. */
function answerIn(url: URL, response: ServerResponse): Answer {
  const code = url.searchParams.get('code');
  response.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
  response.end(code ? 'Signed in. You can close this tab and go back to VS Code.' : 'Sign-in was not approved.');
  return code
    ? { code, issuer: url.searchParams.get('iss') ?? undefined }
    : { error: url.searchParams.get('error') ?? 'no code returned' };
}

/** Registers the extension with T3 and returns the client id it gives. */
async function registerClient(base: string, redirect: string): Promise<string> {
  const registration = await fetch(new URL('/oauth/mcp/register', base), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Skírnir for VS Code',
      redirect_uris: [redirect],
      token_endpoint_auth_method: 'none',
    }),
  });
  if (!registration.ok) {
    throw new Error(`T3 refused to register the extension (HTTP ${registration.status}).`);
  }
  const clientId = textOf(record(await registration.json()).client_id);
  if (!clientId) {
    throw new Error("T3 didn't register the extension.");
  }
  return clientId;
}

/** The token in T3's reply to the code exchange. */
function tokenFrom({ status, body }: { readonly status: number; readonly body: string }): Token {
  const token = record(parseJson(body));
  const accessToken = textOf(token.access_token);
  if (status !== 200 || !accessToken) {
    const reason = textOf(token.error_description) ?? textOf(token.error);
    throw new Error(`T3 didn't issue a token (HTTP ${status})${reason ? `: ${reason}` : '.'}`);
  }
  const seconds = typeof token.expires_in === 'number' ? token.expires_in : 3600;
  return { accessToken, expiresAt: Date.now() + seconds * 1000 };
}

/**
 * OAuth sign-in with PKCE: register as a client, let the person approve in a browser,
 * and receive the code on a temporary listener on this machine.
 */
export async function signIn(
  base: string,
  open: (url: string) => PromiseLike<unknown>,
  /** Maps the listener's address to the one the browser can reach (Remote SSH, WSL). */
  mapRedirect: (url: string) => PromiseLike<string> = (url) => Promise.resolve(url),
  signal?: AbortSignal
): Promise<Token> {
  const state = randomBytes(16).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  const callback = await listenForAnswer(state, signal);
  try {
    const redirect = await mapRedirect(callback.address);
    const clientId = await registerClient(base, redirect);

    const authorize = new URL('/oauth/mcp/authorize', base);
    authorize.search = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: redirect,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      state,
    }).toString();
    await open(authorize.toString());

    const answer = await callback.answered;
    if ('error' in answer) {
      throw new Error(`Sign-in didn't complete: ${answer.error}.`);
    }
    const form = new URLSearchParams({
      grant_type: 'authorization_code',
      code: answer.code,
      redirect_uri: redirect,
      client_id: clientId,
      code_verifier: verifier,
    });
    return tokenFrom(await postForm(new URL('/oauth/mcp/token', base), form, answer.issuer));
  } finally {
    callback.close();
  }
}

/**
 * Posts a form to T3, naming the address the browser used. T3 ties a sign-in code to that address,
 * and with Remote SSH it differs from ours when the forwarded port had to change. `fetch` doesn't
 * allow setting the Host header, hence `http`.
 */
function postForm(url: URL, form: URLSearchParams, browserAddress?: string): Promise<{ status: number; body: string }> {
  const body = form.toString();
  const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const request = send(
      url,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          'content-length': Buffer.byteLength(body),
          ...(browserAddress ? { host: new URL(browserAddress).host } : {}),
        },
        timeout: 30_000,
      },
      (response) => {
        let text = '';
        response.setEncoding('utf8');
        response.on('data', (chunk) => (text += chunk));
        response.on('end', () => resolve({ status: response.statusCode ?? 0, body: text }));
        response.on('error', reject);
      }
    );
    request.on('timeout', () => request.destroy(new Error('T3 did not answer in time.')));
    request.on('error', reject);
    request.end(body);
  });
}

export class McpClient {
  private session?: Promise<string | undefined>;
  private nextId = 0;

  constructor(
    readonly base: string,
    private readonly token: string
  ) {}

  /** Calls one T3 tool and returns its result, checked to be what the caller expects. */
  async read<T>(name: string, guard: Guard<T>, args: Record<string, unknown> = {}): Promise<T> {
    const result = await this.call(name, args);
    if (!guard(result)) {
      throw new Error(`T3 sent an unexpected reply to ${name}.`);
    }
    return result;
  }

  /** Calls one T3 tool and returns its structured result. */
  async call(name: string, args: Record<string, unknown> = {}): Promise<unknown> {
    let response = await this.request('tools/call', { name, arguments: args }, await this.open());
    // The server forgets sessions when it restarts.
    if (response.status === 404) {
      this.session = undefined;
      response = await this.request('tools/call', { name, arguments: args }, await this.open());
    }
    const result = record(await readRpc(response));
    if (result.isError) {
      const content: unknown = Array.isArray(result.content) ? result.content[0] : undefined;
      const message = errorText(textOf(record(content).text));
      throw new Error(message ? explain(message) : `T3 couldn't run ${name}.`);
    }
    return result.structuredContent;
  }

  private open(): Promise<string | undefined> {
    this.session ??= (async () => {
      const response = await this.request('initialize', {
        protocolVersion: PROTOCOL,
        capabilities: {},
        clientInfo: { name: 'skirnir', version: '1' },
      });
      await readRpc(response);
      const session = response.headers.get('mcp-session-id') ?? undefined;
      await this.request('notifications/initialized', {}, session, true);
      return session;
    })().catch((err) => {
      this.session = undefined;
      throw err;
    });
    return this.session;
  }

  private async request(method: string, params: unknown, session?: string, isNotification = false): Promise<Response> {
    const response = await fetch(new URL('/mcp', this.base), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${this.token}`,
        ...(session ? { 'mcp-session-id': session, 'mcp-protocol-version': PROTOCOL } : {}),
      },
      body: JSON.stringify({ jsonrpc: '2.0', ...(isNotification ? {} : { id: ++this.nextId }), method, params }),
      signal: AbortSignal.timeout(30_000),
    });
    if (response.status === 401) {
      throw new SignInRequired();
    }
    return response;
  }
}

/** Reads a JSON-RPC reply, whether it came as plain JSON or as an event stream. */
async function readRpc(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`T3 answered HTTP ${response.status}.`);
  }
  const bodies = text.trimStart().startsWith('{')
    ? [text]
    : text.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5));
  for (const body of bodies) {
    const message = record(parseJson(body));
    if (message.error) {
      throw new Error(textOf(record(message.error).message) ?? 'T3 refused the request.');
    }
    if (message.result !== undefined) {
      return message.result;
    }
  }
  throw new Error('T3 sent an empty reply.');
}

function errorText(text: string | undefined): string | undefined {
  try {
    return textOf(record(parseJson(text ?? '')).message) ?? text;
  } catch {
    return text;
  }
}

/** T3's names for the access levels, as its sign-in page words them. */
const LEVELS: Record<string, string> = {
  'approval-required': 'Supervised',
  'auto-accept-edits': 'Auto-accept edits',
  auto: 'Auto',
  'full-access': 'Full access',
};

/** Rewords T3's refusals about access, which are written for agents. Other messages are kept. */
function explain(message: string): string {
  if (message.includes('approved for read-only access')) {
    return 'Skírnir was approved for Read only. To start or reply to threads, run "Skírnir: Sign Out of Threads View", then sign in with Supervised or higher.';
  }
  const above = message.match(/runs in ([a-z-]+)\/\w+, above this caller's ([a-z-]+)\/\w+ limit/);
  const needed = above && LEVELS[above[1]];
  const approved = above && LEVELS[above[2]];
  // The same level on both sides means something else is over the limit, so T3's text says more.
  if (needed && approved && needed !== approved) {
    return `This thread runs with ${needed}, but Skírnir was approved for ${approved}. Do this in T3, or sign out and sign in with ${needed}.`;
  }
  return message;
}
