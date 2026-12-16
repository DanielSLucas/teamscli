import type { DatabaseSync } from 'node:sqlite';
import type { CalendarEvent, CalendarEventDetail } from '../models.ts';

/** Drops every stored event and stores these. Caller owns the surrounding transaction. */
export function replaceCalendarEventsInTransaction(db: DatabaseSync, events: CalendarEvent[]): void {
  db.exec('DELETE FROM calendar_events');
  for (const event of events) upsertCalendarEvent(db, event);
}

/** Stores the list fields only: attendees, description and join link stay online (`calendar show`). */
export function upsertCalendarEvent(db: DatabaseSync, event: CalendarEvent | CalendarEventDetail): void {
  const { attendees: _attendees, description: _description, joinUrl: _joinUrl, ...listed } = event as CalendarEventDetail;
  db.prepare(`
    INSERT INTO calendar_events (id, start_at, end_at, event)
    VALUES (:id, :startAt, :endAt, :event)
    ON CONFLICT (id) DO UPDATE SET
      start_at = excluded.start_at,
      end_at = excluded.end_at,
      event = excluded.event
  `).run({ id: listed.id, startAt: listed.startAt, endAt: listed.endAt, event: JSON.stringify(listed) });
}

/** Events overlapping `[startAt, endAt)`, sorted by start. */
export function listCalendarEvents(db: DatabaseSync, startAt: string, endAt: string): CalendarEvent[] {
  return db
    .prepare(`
      SELECT event FROM calendar_events
      WHERE start_at < :endAt AND (end_at > :startAt OR start_at >= :startAt)
      ORDER BY start_at, id
    `)
    .all({ startAt, endAt })
    .map((row) => JSON.parse(row.event as string) as CalendarEvent);
}
