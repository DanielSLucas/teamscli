import { CliError } from '../../errors.ts';
import type { CalendarEvent } from '../../models.ts';
import { databasePath } from '../../runtime/paths.ts';
import { listCalendarEvents } from '../../store/calendar.ts';
import { getCheckpoint } from '../../store/checkpoints.ts';
import { openDatabase } from '../../store/database.ts';
import { CALENDAR_DAYS_AHEAD, CALENDAR_DAYS_BACK, CALENDAR_SCOPE, calendarWindow } from '../../sync/calendar.ts';
import { listEvents } from '../../teams/calendar.ts';
import { createTeamsClient } from '../../teams/client.ts';
import type { Command, CommandContext } from '../command.ts';
import { formatTime, renderCalendarEvents } from '../output.ts';
import { teamsSession } from '../session.ts';

const command: Command<CalendarEvent[]> = {
  name: 'calendar list',
  summary: 'List your locally stored calendar events (this week by default)',
  usage: '[--from YYYY-MM-DD] [--to YYYY-MM-DD] [--live]',
  options: { from: { type: 'string' }, to: { type: 'string' }, live: { type: 'boolean' } },
  optionHelp: {
    from: { valueName: 'YYYY-MM-DD', description: 'First day, local time (default: Monday of this week).' },
    to: { valueName: 'YYYY-MM-DD', description: 'Last day, inclusive (default: six days after --from).' },
    live: { description: 'Read from Outlook now instead of the local store; works for any date.' },
  },
  mutates: false,
  async run(ctx, { values }) {
    const from = localDay(values.from, '--from') ?? startOfWeek(ctx.now());
    const to = localDay(values.to, '--to') ?? addDays(from, 6);
    if (to < from) throw new CliError('usage', '--to must not be before --from.');
    const startAt = from.toISOString();
    const endAt = addDays(to, 1).toISOString();
    const events = values.live === true
      ? await listEvents(createTeamsClient({ fetch: ctx.fetch, session: teamsSession(ctx) }), startAt, endAt)
      : listStored(ctx, startAt, endAt);
    // All-day events are dates sent as midnight UTC, so the range in local time also catches the neighbouring day's.
    const [firstDay, dayAfter] = [formatTime(startAt).slice(0, 10), formatTime(endAt).slice(0, 10)];
    return events.filter((event) => !event.isAllDay || (event.startAt.slice(0, 10) < dayAfter && event.endAt.slice(0, 10) > firstDay));
  },
  render: renderCalendarEvents,
};

/** Refuses days the last sync did not read, so a missing answer never looks like a free day. */
function listStored(ctx: CommandContext, startAt: string, endAt: string): CalendarEvent[] {
  const db = openDatabase(databasePath(ctx.home, ctx.account), { readOnly: true });
  try {
    const checkpoint = getCheckpoint(db, CALENDAR_SCOPE);
    if (checkpoint === null) throw new CliError('not_found', 'The calendar is not synced yet. Run "teamscli sync" first, or pass --live.');
    const window = calendarWindow(new Date(checkpoint.updatedAt));
    if (startAt < window.startAt || endAt > window.endAt) {
      throw new CliError('not_found', `The stored calendar covers ${CALENDAR_DAYS_BACK} days before and ${CALENDAR_DAYS_AHEAD} days after the last sync (${formatTime(checkpoint.updatedAt).slice(0, 10)}). Pass --live for other days.`);
    }
    return listCalendarEvents(db, startAt, endAt);
  } finally {
    db.close();
  }
}

/** Local midnight of a `YYYY-MM-DD` option; undefined when the option is absent. */
function localDay(value: unknown, name: string): Date | undefined {
  if (value === undefined) return undefined;
  const match = typeof value === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
  const day = match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : null;
  // Date rolls 2026-13-01 or 2026-02-30 over into another day; refuse those instead.
  if (!match || !day || day.getMonth() !== Number(match[2]) - 1 || day.getDate() !== Number(match[3])) throw new CliError('usage', `${name} must be a date like 2026-11-23.`);
  return day;
}

/** Local midnight of the Monday of `now`'s week. */
function startOfWeek(now: Date): Date {
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return addDays(day, -((day.getDay() + 6) % 7));
}

/** Calendar days in local time, so a daylight saving change does not shift midnight. */
function addDays(day: Date, days: number): Date {
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() + days);
}

export default command;
