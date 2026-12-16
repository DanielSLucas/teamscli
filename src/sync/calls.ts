import type { DatabaseSync } from 'node:sqlite';
import { upsertCallsInTransaction } from '../store/calls.ts';
import { upsertCheckpointInTransaction } from '../store/checkpoints.ts';
import { transaction } from '../store/database.ts';
import { listCallLogs } from '../teams/calls.ts';
import type { Endpoints, TeamsClient } from '../teams/client.ts';

/** Checkpoint scope; present once the call history was stored at least once. */
export const CALLS_SCOPE = 'calls';

export interface SyncCallsOptions {
  db: DatabaseSync;
  client: TeamsClient;
  endpoints: Endpoints;
  now: () => Date;
}

/** Stores the call history and returns how many calls Teams listed. Calls Teams no longer lists are kept. */
export async function syncCalls({ db, client, endpoints, now }: SyncCallsOptions): Promise<number> {
  // shortcut: reads the whole history on each new call (one page of 200 held about six months); follow its syncState if it grows slow.
  const calls = await listCallLogs(client, endpoints);
  transaction(db, () => {
    upsertCallsInTransaction(db, calls);
    upsertCheckpointInTransaction(db, {
      scope: CALLS_SCOPE, syncState: null, backwardLink: null, oldestMessageAt: null, historyComplete: false, updatedAt: now().toISOString(),
    });
  });
  return calls.length;
}
