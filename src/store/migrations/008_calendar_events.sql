-- Snapshot of the Outlook calendar around the last sync (sync/calendar.ts); every sync replaces it whole.
CREATE TABLE calendar_events (
  id TEXT PRIMARY KEY,
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  -- The whole CalendarEvent as JSON.
  event TEXT NOT NULL
) STRICT;

CREATE INDEX calendar_events_by_time ON calendar_events (start_at);
