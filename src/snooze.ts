// How long a thread can be snoozed for. No VS Code imports, so it can be tested with plain Node.

/** T3 has no "until woken by hand": its own page snoozes to the end of time. */
export const INDEFINITELY = '9999-12-31T23:59:59Z';

export interface SnoozeChoice {
  readonly label: string;
  /** When the thread comes back, as T3 takes it. */
  readonly until: string;
}

const HOUR_MS = 3_600_000;
const MORNING = 9;
const MONDAY = 1;

/** The given day, a number of days on, at nine in the morning of the local time. */
function morning(from: Date, daysAhead: number): Date {
  const day = new Date(from);
  day.setDate(day.getDate() + daysAhead);
  day.setHours(MORNING, 0, 0, 0);
  return day;
}

/** The days from `from` to the next Monday: never today, so on a Monday it is a week. */
function daysToMonday(from: Date): number {
  return ((MONDAY - from.getDay() + 7) % 7) || 7;
}

/** What a thread can be snoozed for, from now. */
export function snoozeChoices(now: Date): SnoozeChoice[] {
  const after = (hours: number): string => new Date(now.getTime() + hours * HOUR_MS).toISOString();
  return [
    { label: 'In 1 hour', until: after(1) },
    { label: 'In 3 hours', until: after(3) },
    { label: 'Tomorrow morning', until: morning(now, 1).toISOString() },
    { label: 'Next Monday morning', until: morning(now, daysToMonday(now)).toISOString() },
    { label: 'Indefinitely', until: INDEFINITELY },
  ];
}
