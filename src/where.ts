// Where a new thread works: in the folder itself, or in a worktree of its own made from a branch. No VS Code imports,
// so it can be tested with plain Node.
import { isRecord } from './guards';

/** The branches a new worktree can start from, and the one the folder has checked out. */
export interface Branches {
  readonly current?: string;
  readonly names: readonly string[];
}

/** The most branches offered; a repository can have hundreds. */
export const BRANCH_LIMIT = 50;

/** What T3 answers to `vcs.listRefs`, as local branches with the checked-out one first. Nothing for a folder that is no repository. */
export function branchesFrom(result: unknown): Branches | undefined {
  if (!isRecord(result) || result.isRepo !== true || !Array.isArray(result.refs)) {
    return undefined;
  }
  const local = result.refs.filter(isRecord).filter((r) => r.isRemote !== true && typeof r.name === 'string');
  const names = local.map((r) => String(r.name));
  const current = local.find((r) => r.current === true);
  const currentName = current ? String(current.name) : undefined;
  const ordered = currentName ? [currentName, ...names.filter((n) => n !== currentName)] : names;
  return ordered.length ? { current: currentName, names: ordered.slice(0, BRANCH_LIMIT) } : undefined;
}

export const IN_FOLDER = 'folder';
const WORKTREE = 'worktree:';

/** The page's choice for a branch: a worktree made from it. */
export function worktreeChoice(branch: string): string {
  return `${WORKTREE}${branch}`;
}

/**
 * What T3 is told for the page's choice. Only a branch we listed is accepted; anything else works in the folder itself.
 */
export function strategyFor(choice: string | undefined, branches: readonly string[]): { type: 'root' } | { type: 'worktree'; baseRef: string } {
  const branch = choice?.startsWith(WORKTREE) ? choice.slice(WORKTREE.length) : undefined;
  return branch !== undefined && branches.includes(branch) ? { type: 'worktree', baseRef: branch } : { type: 'root' };
}
