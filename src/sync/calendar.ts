import type { DatabaseSync } from 'node:sqlite';
import { replaceCalendarEventsInTransaction } from '../store/calendar.ts';
import { upsertCheckpointInTransaction } from '../store/checkpoints.ts';
import { transaction } from '../store/database.ts';
import { listEvents } from '../teams/calendar.ts';
import type { TeamsClient } from '../teams/client.ts';

/** Checkpoint scope; its `updatedAt` is when the stored snapshot was read. */
export const CALENDAR_SCOPE = 'calendar';
export const CALENDAR_DAYS_BACK = 30;
export const CALENDAR_DAYS_AHEAD = 90;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface SyncCalendarOptions {
  db: DatabaseSync;
  client: TeamsClient;
  now: () => Date;
}

/** What a snapshot read at `at` covers. One extra day per side keeps the first and last local days whole in any timezone. */
export function calendarWindow(at: Date): { startAt: string; endAt: string } {
  return {
    startAt: new Date(at.getTime() - (CALENDAR_DAYS_BACK + 1) * DAY_MS).toISOString(),
    endAt: new Date(at.getTime() + (CALENDAR_DAYS_AHEAD + 1) * DAY_MS).toISOString(),
  };
}

/** Replaces the stored calendar, so moved and removed events do not linger. Returns how many events it stored. */
export async function syncCalendar({ db, client, now }: SyncCalendarOptions): Promise<number> {
  const at = now();
  const { startAt, endAt } = calendarWindow(at);
  const events = await listEvents(client, startAt, endAt);
  transaction(db, () => {
    replaceCalendarEventsInTransaction(db, events);
    upsertCheckpointInTransaction(db, {
      scope: CALENDAR_SCOPE, syncState: null, backwardLink: null, oldestMessageAt: null, historyComplete: false, updatedAt: at.toISOString(),
    });
  });
  return events.length;
}
