// How a message to an open thread is handed to T3. No VS Code imports, so it can be tested with plain Node.

/** What T3 does with a message: start a run, hold it for after the current one, or add it to the current one. */
export type DispatchMode =
  | { readonly type: 'start_immediately' }
  | { readonly type: 'queue_after_active' }
  | { readonly type: 'steer_active'; readonly targetRunId: string };

/** Steer needs a run to steer; with none running, the message simply starts one. */
export function dispatchModeFor(activeRunId: string | undefined, delivery: string | undefined): DispatchMode {
  if (!activeRunId) {
    return { type: 'start_immediately' };
  }
  return delivery === 'steer' ? { type: 'steer_active', targetRunId: activeRunId } : { type: 'queue_after_active' };
}
