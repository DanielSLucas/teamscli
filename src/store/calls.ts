import type { DatabaseSync } from 'node:sqlite';
import type { CallLog, CallParty } from '../models.ts';

export interface CallFilter {
  direction?: string;
  state?: string;
  voicemail?: boolean;
  limit: number;
}

/** Caller owns the surrounding transaction. */
export function upsertCallsInTransaction(db: DatabaseSync, calls: CallLog[]): void {
  const statement = db.prepare(`
    INSERT INTO calls (id, call_id, start_at, connect_at, end_at, duration_seconds, direction, state, is_group, is_voicemail,
      originator_id, originator_name, target_id, target_name, participants, chat_id)
    VALUES (:id, :callId, :startAt, :connectAt, :endAt, :durationSeconds, :direction, :state, :isGroup, :isVoicemail,
      :originatorId, :originatorName, :targetId, :targetName, :participants, :chatId)
    ON CONFLICT (id) DO UPDATE SET
      call_id = excluded.call_id,
      start_at = excluded.start_at,
      connect_at = excluded.connect_at,
      end_at = excluded.end_at,
      duration_seconds = excluded.duration_seconds,
      direction = excluded.direction,
      state = excluded.state,
      is_group = excluded.is_group,
      is_voicemail = excluded.is_voicemail,
      originator_id = excluded.originator_id,
      originator_name = excluded.originator_name,
      target_id = excluded.target_id,
      target_name = excluded.target_name,
      participants = excluded.participants,
      chat_id = excluded.chat_id
  `);
  for (const { originator, target, participants, isGroup, isVoicemail, ...call } of calls) {
    statement.run({
      ...call,
      isGroup: Number(isGroup),
      isVoicemail: Number(isVoicemail),
      originatorId: originator.id,
      originatorName: originator.name,
      targetId: target.id,
      targetName: target.name,
      participants: JSON.stringify(participants),
    });
  }
}

/** Newest first. */
export function listCalls(db: DatabaseSync, { direction, state, voicemail = false, limit }: CallFilter): CallLog[] {
  return db
    .prepare(`
      SELECT * FROM calls
      WHERE (:direction IS NULL OR direction = :direction)
        AND (:state IS NULL OR state = :state)
        AND (:voicemail = 0 OR is_voicemail = 1)
      ORDER BY start_at DESC, id DESC
      LIMIT :limit
    `)
    .all({ direction: direction ?? null, state: state ?? null, voicemail: Number(voicemail), limit })
    .map(toCall);
}

function toCall(row: Record<string, unknown>): CallLog {
  return {
    id: row.id as string,
    callId: row.call_id as string,
    startAt: row.start_at as string,
    connectAt: row.connect_at as string | null,
    endAt: row.end_at as string,
    durationSeconds: row.duration_seconds as number | null,
    direction: row.direction as CallLog['direction'],
    state: row.state as string,
    isGroup: row.is_group === 1,
    isVoicemail: row.is_voicemail === 1,
    originator: { id: row.originator_id as string, name: row.originator_name as string | null },
    target: { id: row.target_id as string | null, name: row.target_name as string | null },
    participants: JSON.parse(row.participants as string) as CallParty[],
    chatId: row.chat_id as string | null,
  };
}
