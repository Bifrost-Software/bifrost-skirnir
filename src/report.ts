// The link to a new bug report with what is already known filled in.
// No VS Code imports, so it can be run and tested with plain Node.

const ISSUES = 'https://github.com/Bifrost-Software/bifrost-skirnir/issues/new';

/** Versions and system only: never a path, a name, a link to a server or a token. */
export interface ProblemDetails {
  readonly skirnir: string;
  readonly t3?: string;
  readonly editor: string;
}

/** What a bug report form is filled with. Its field ids are those in .github/ISSUE_TEMPLATE/bug.yml. */
export function reportUrl(details: ProblemDetails): string {
  const fields: Record<string, string | undefined> = {
    template: 'bug.yml',
    skirnir: details.skirnir,
    t3: details.t3,
    editor: details.editor,
  };
  const query = Object.entries(fields)
    .filter((entry): entry is [string, string] => Boolean(entry[1]))
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join('&');
  return `${ISSUES}?${query}`;
}
