-- `watch` reads the new messages of every conversation on each pass; messages_by_time only helps within one.
CREATE INDEX messages_by_created ON messages (created_at);
