// Turns the change T3 reports for a file into the two sides of a diff view. No VS Code imports, so it can be
// tested with plain Node.

import { text } from './guards';

export interface DiffSides {
  readonly before: string;
  readonly after: string;
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/** What the lines of a unified diff hold on each side. */
class Sides {
  readonly before: string[] = [];
  readonly after: string[] = [];
  hunks = 0;

  /** A line that is the same on both sides: a heading, so that changed parts are told apart. */
  heading(line: string): void {
    this.before.push(line);
    this.after.push(line);
  }

  line(kind: string, text: string): void {
    if (kind !== '+') {
      this.before.push(text);
    }
    if (kind !== '-') {
      this.after.push(text);
    }
  }
}

/** Reads one hunk's lines, as many as its header says, and returns where the next part starts. */
function readHunk(lines: readonly string[], start: number, header: RegExpExecArray, sides: Sides): number {
  let oldLeft = Number(header[2] ?? 1);
  let newLeft = Number(header[4] ?? 1);
  let at = start;
  while (at < lines.length && (oldLeft > 0 || newLeft > 0)) {
    const kind = lines[at].charAt(0);
    if (kind === '\\') {
      // "\ No newline at end of file" says something about the line before it.
      at += 1;
      continue;
    }
    if (kind !== ' ' && kind !== '-' && kind !== '+' && lines[at] !== '') {
      break;
    }
    // An empty line stands for an empty context line that lost its space.
    const text = lines[at].slice(1);
    sides.line(kind === '' ? ' ' : kind, text);
    oldLeft -= kind === '+' ? 0 : 1;
    newLeft -= kind === '-' ? 0 : 1;
    at += 1;
  }
  return at;
}

/**
 * The old and new side of a unified diff (as git writes it), with only the parts it shows. Each file and
 * each hunk starts with its own heading line on both sides, so the view compares the changes, not the gaps.
 * Nothing when the text holds no hunk.
 */
export function sidesOfDiff(diff: string): DiffSides | undefined {
  const lines = diff.split(/\r?\n/);
  const sides = new Sides();
  let at = 0;
  while (at < lines.length) {
    const line = lines[at];
    const header = HUNK.exec(line);
    if (header) {
      sides.heading(line);
      sides.hunks += 1;
      at = readHunk(lines, at + 1, header, sides);
    } else {
      if (line.startsWith('diff --git ') || line.startsWith('+++ ')) {
        sides.heading(line);
      }
      at += 1;
    }
  }
  return sides.hunks ? { before: sides.before.join('\n'), after: sides.after.join('\n') } : undefined;
}

/**
 * The change a file_change item carries: its diff when T3 sends one, else the text before and after.
 * Nothing when it carries neither, as when the agent's tool reports only that a file changed.
 */
export function sidesOfChange(item: { readonly diffStr?: unknown; readonly oldStr?: unknown; readonly newStr?: unknown }): DiffSides | undefined {
  const diff = text(item.diffStr);
  const fromDiff = diff ? sidesOfDiff(diff) : undefined;
  if (fromDiff) {
    return fromDiff;
  }
  const before = text(item.oldStr);
  const after = text(item.newStr);
  return before !== undefined && after !== undefined && before !== after ? { before, after } : undefined;
}
