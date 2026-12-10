// Checks for data that comes from outside the extension: T3, the chat page and stored secrets.
// No VS Code imports, so it can be run and tested with plain Node.

export type Guard<T> = (value: unknown) => value is T;

export function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The value's fields, or none when it isn't an object. */
export function record(value: unknown): Readonly<Record<string, unknown>> {
  return isRecord(value) ? value : {};
}

export function text(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

export function hasStrings<K extends string>(
  value: unknown,
  ...keys: readonly K[]
): value is Readonly<Record<string, unknown>> & Readonly<Record<K, string>> {
  return isRecord(value) && keys.every((key) => typeof value[key] === 'string');
}

/** The entries that pass the check. Empty when the value isn't a list. */
export function listOf<T>(value: unknown, guard: Guard<T>): T[] {
  return Array.isArray(value) ? value.filter(guard) : [];
}

export function isArrayOf<T>(value: unknown, guard: Guard<T>): value is T[] {
  return Array.isArray(value) && value.every(guard);
}

export function isString(value: unknown): value is string {
  return typeof value === 'string';
}

export function parseJson(json: string): unknown {
  const value: unknown = JSON.parse(json);
  return value;
}

export function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}
