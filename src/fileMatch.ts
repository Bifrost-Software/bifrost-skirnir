// Which files to offer for "@" in the message box. No VS Code imports, so it can be tested with plain Node.

/** How many files are offered at once. */
export const FILE_LIMIT = 8;

/**
 * The paths that match what was typed after "@", best first: those whose file name starts with it, then
 * whose name contains it, then whose path contains it. Case does not matter. Nothing typed gives the first few.
 */
export function matchFiles(paths: readonly string[], query: string, limit: number = FILE_LIMIT): string[] {
  const wanted = query.toLowerCase().replace(/\\/g, '/');
  if (!wanted) {
    return paths.slice(0, limit);
  }
  const ranked: { path: string; rank: number }[] = [];
  for (const path of paths) {
    const lower = path.toLowerCase();
    const name = lower.slice(lower.lastIndexOf('/') + 1);
    const rank = name.startsWith(wanted) ? 0 : name.includes(wanted) ? 1 : lower.includes(wanted) ? 2 : -1;
    if (rank >= 0) {
      ranked.push({ path, rank });
    }
  }
  // Shorter paths first among equals: they are nearer the top of the project.
  ranked.sort((a, b) => a.rank - b.rank || a.path.length - b.path.length || a.path.localeCompare(b.path));
  return ranked.slice(0, limit).map((r) => r.path);
}
