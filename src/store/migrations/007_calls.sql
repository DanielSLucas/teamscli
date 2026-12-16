-- Call history (Teams `48:calllogs`). Names are as Teams sent them; readers fill gaps from `people`.
-- No foreign key on chat_id: a call can belong to a chat that is not synced.
CREATE TABLE calls (
  id TEXT PRIMARY KEY,
  call_id TEXT NOT NULL,
  start_at TEXT NOT NULL,
  connect_at TEXT,
  end_at TEXT NOT NULL,
  duration_seconds INTEGER,
  direction TEXT NOT NULL,
  state TEXT NOT NULL,
  is_group INTEGER NOT NULL CHECK (is_group IN (0, 1)),
  is_voicemail INTEGER NOT NULL CHECK (is_voicemail IN (0, 1)),
  originator_id TEXT NOT NULL,
  originator_name TEXT,
  -- Null for group calls you started.
  target_id TEXT,
  target_name TEXT,
  -- JSON [{ id, name }]; empty for one-to-one calls.
  participants TEXT NOT NULL,
  chat_id TEXT
) STRICT;

CREATE INDEX calls_by_time ON calls (start_at);
