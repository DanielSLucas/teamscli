import type { DatabaseSync } from 'node:sqlite';

export interface StoreStats {
  conversations: number;
  messages: number;
  people: number;
  calls: number;
  calendarEvents: number;
  oldestMessageAt: string | null;
  newestMessageAt: string | null;
}

export function storeStats(db: DatabaseSync): StoreStats {
  return db
    .prepare(`
      SELECT
        (SELECT count(*) FROM conversations) AS conversations,
        (SELECT count(*) FROM messages) AS messages,
        (SELECT count(*) FROM people) AS people,
        (SELECT count(*) FROM calls) AS calls,
        (SELECT count(*) FROM calendar_events) AS calendarEvents,
        (SELECT min(created_at) FROM messages) AS oldestMessageAt,
        (SELECT max(created_at) FROM messages) AS newestMessageAt
    `)
    .get() as unknown as StoreStats;
}
