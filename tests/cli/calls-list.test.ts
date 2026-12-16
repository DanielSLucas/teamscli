import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runTestCli } from '../helpers/cli.ts';
import { aConversation } from '../helpers/builders.ts';
import { databasePath } from '../../src/runtime/paths.ts';
import { openDatabase } from '../../src/store/database.ts';
import { upsertConversations } from '../../src/store/conversations.ts';
import { upsertPeople } from '../../src/store/people.ts';
import { syncCalls } from '../../src/sync/calls.ts';
import { createTeamsClient } from '../../src/teams/client.ts';
import { fakeFetch, fakeSession, TEST_ENDPOINTS } from '../helpers/fake-fetch.ts';

const page = JSON.parse(readFileSync(new URL('../fixtures/teams/calllogs-page.json', import.meta.url), 'utf8'));
const url = `${TEST_ENDPOINTS.chatService}/v1/users/ME/conversations/48%3Acalllogs/messages?view=msnp24Equivalent&pageSize=200`;

/** Stores the fixture as a sync does, then runs the command signed out and with a `fetch` that fails. */
async function calls(args: string[], { seed = false, synced = true } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'teamscli-'));
  try {
    const db = openDatabase(databasePath(home, 'work'));
    if (seed) {
      upsertPeople(db, [{ id: '8:orgid:carol', displayName: 'Carol Example', email: null }]);
      upsertConversations(db, [aConversation({ id: '19:group@thread.v2', title: 'Dev team' })]);
    }
    if (synced) {
      const client = createTeamsClient({ fetch: fakeFetch([{ url, json: page }]).fetch, session: fakeSession() });
      // Twice: a repeated sync must not duplicate calls.
      for (let i = 0; i < 2; i++) await syncCalls({ db, client, endpoints: TEST_ENDPOINTS, now: () => new Date('2026-01-04T00:00:00Z') });
    }
    db.close();
    return await runTestCli(['--store', home, '--account', 'work', ...args], { fetch: fakeFetch([]).fetch });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

test('calls list works offline and signed out, newest first, without recordings', async () => {
  const run = await calls(['--json', 'calls', 'list']);

  assert.equal(run.code, 0, run.stderr);
  const data = JSON.parse(run.stdout).data;
  assert.deepEqual(data.map((call: { id: string }) => call.id), ['1700000000003', '1700000000001', '1700000000004', '1700000000005']);
  assert.deepEqual(data[3].target, { id: null, name: null }); // a group call you started has no target
  assert.deepEqual(data[1], {
    id: '1700000000001',
    callId: 'call-a',
    startAt: '2026-01-02T10:00:00.123Z',
    connectAt: '2026-01-02T10:00:04.000Z',
    endAt: '2026-01-02T10:03:07.999Z',
    durationSeconds: 183, // truncated, as the Teams History list shows it
    direction: 'incoming',
    state: 'accepted',
    isGroup: false,
    isVoicemail: false,
    originator: { id: '8:orgid:bob', name: 'Bob Example' },
    target: { id: '8:orgid:self', name: null },
    participants: [],
    chatId: null,
  });
  assert.equal(data[0].isVoicemail, true);
  assert.equal(data[2].durationSeconds, null);
});

test('calls list filters by direction, state and voicemail', async () => {
  const ids = async (...filter: string[]) => JSON.parse((await calls(['--json', 'calls', 'list', ...filter])).stdout).data.map((call: { id: string }) => call.id);

  assert.deepEqual(await ids('--direction', 'incoming'), ['1700000000001', '1700000000004']);
  assert.deepEqual(await ids('--state', 'missed'), ['1700000000004']);
  assert.deepEqual(await ids('--voicemail'), ['1700000000003']);
  assert.deepEqual(await ids('--limit', '1'), ['1700000000003']);
  assert.equal((await calls(['calls', 'list', '--direction', 'sideways'])).code, 2);
});

test('calls list names the other party and group chat from the local store', async () => {
  const run = await calls(['calls', 'list'], { seed: true });

  assert.equal(run.code, 0, run.stderr);
  const lines = run.stdout.trim().split('\n');
  assert.match(lines[1] ?? '', /out\s+voicemail\s+0m06s\s+Carol Example\s+-$/);
  assert.match(lines[2] ?? '', /in\s+accepted\s+3m03s\s+Bob Example\s+-$/);
  assert.match(lines[4] ?? '', /out\s+accepted\s+5m00s\s+Dev team\s+19:group@thread\.v2$/);
  assert.match(lines[3] ?? '', /in\s+missed\s+-\s+Dev team \(from Bob Example\)\s+19:group@thread\.v2$/);
});

test('calls list without synced names lists group participants by id', async () => {
  const run = await calls(['calls', 'list', '--state', 'missed']);

  assert.match(run.stdout, /8:orgid:bob, 8:orgid:carol \(from Bob Example\)/);
});

test('calls list before the first call sync is not_found instead of an empty list', async () => {
  const run = await calls(['calls', 'list'], { synced: false });

  assert.equal(run.code, 5);
  assert.match(run.stderr, /teamscli sync/);
});
