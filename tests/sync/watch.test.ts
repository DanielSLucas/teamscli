import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CliError } from '../../src/errors.ts';
import type { Message } from '../../src/models.ts';
import { upsertConversations } from '../../src/store/conversations.ts';
import { openDatabase } from '../../src/store/database.ts';
import { upsertMessages } from '../../src/store/messages.ts';
import { runWatch, type WatchOptions } from '../../src/sync/watch.ts';
import { aConversation, aMessage } from '../helpers/builders.ts';

const at = (minute: number) => `2026-01-01T10:0${minute}:00.000Z`;

/** Runs `passes` sync passes; each one stores the messages given for it, or fails with the given error. */
async function watch(passes: Array<Message[] | Error>, overrides: Partial<WatchOptions> = {}) {
  const db = openDatabase(':memory:');
  upsertConversations(db, [aConversation(), aConversation({ id: 'other' })]);
  const controller = new AbortController();
  const received: string[] = [];
  const logs: string[] = [];
  const sleeps: number[] = [];
  let pass = 0;
  const result = await runWatch({
    db,
    after: at(0),
    selfId: 'self',
    once: false,
    intervalSeconds: 30,
    signal: controller.signal,
    log: (line) => logs.push(line),
    sync: async () => {
      const step = passes[pass++]!;
      if (step instanceof Error) throw step;
      upsertMessages(db, step);
    },
    sleep: async (ms) => {
      sleeps.push(ms);
      if (pass >= passes.length) controller.abort();
    },
    deliver: async (message) => void received.push(message.id),
    ...overrides,
  });
  db.close();
  return { result, received, logs, sleeps, passes: pass };
}

test('delivers each matching message once, oldest first, ignoring case and accents', async () => {
  const first = aMessage({ id: '1', createdAt: at(1), text: 'Oi @Bahía, tudo bem?' });
  const second = aMessage({ id: '2', createdAt: at(2), text: '@BAHIA outra' });
  const run = await watch([[second, first], [], [aMessage({ id: '3', createdAt: at(3), text: 'nothing' })]], { contains: '@bahia' });
  assert.deepEqual(run.received, ['1', '2']);
  assert.deepEqual(run.result, []);
});

test('ignores own, old, deleted and system messages, and filters by chat and sender', async () => {
  const messages = [
    aMessage({ id: 'own', createdAt: at(1), senderId: 'self' }),
    aMessage({ id: 'old', createdAt: at(0) }),
    aMessage({ id: 'deleted', createdAt: at(1), deletedAt: at(2) }),
    aMessage({ id: 'system', createdAt: at(1), type: 'ThreadActivity/AddMember' }),
    aMessage({ id: 'elsewhere', createdAt: at(1), conversationId: 'other', senderId: 'alice' }),
    aMessage({ id: 'bob', createdAt: at(1), senderId: 'bob' }),
    aMessage({ id: 'alice', createdAt: at(1), senderId: 'alice' }),
  ];
  assert.deepEqual((await watch([messages])).received, ['alice', 'bob', 'elsewhere']);
  assert.deepEqual((await watch([messages], { conversationId: aConversation().id, senderId: 'alice' })).received, ['alice']);
});

test('once returns the first matches and stops', async () => {
  const run = await watch([[], [aMessage({ id: '1', createdAt: at(1) })], []], { once: true });
  assert.deepEqual(run.result.map(({ id }) => id), ['1']);
  assert.equal(run.passes, 2);
});

test('survives network failures with a growing delay, and stops when the login must be redone', async () => {
  const down = new CliError('remote', 'Teams is unreachable.');
  const run = await watch([down, down, [aMessage({ id: '1', createdAt: at(1) })]]);
  assert.deepEqual(run.received, ['1']);
  assert.deepEqual(run.sleeps, [30_000, 60_000, 30_000]);
  await assert.rejects(watch([new CliError('auth_required', 'Sign in again.')]), { code: 'auth_required' });
});

test('retries a failed delivery before newer messages', async () => {
  const messages = [aMessage({ id: '1', createdAt: at(1) }), aMessage({ id: '2', createdAt: at(2) })];
  const tried: string[] = [];
  const deliver = async ({ id }: Message) => { tried.push(id); if (tried.length === 1) throw new Error('busy'); };
  const flaky = await watch([messages, [], []], { deliver });
  assert.deepEqual(tried, ['1', '1', '2']);
  assert.match(flaky.logs[0]!, /failed \(1\/3\): busy/);
});

test('once does not end while a message is left to retry', async () => {
  const messages = [aMessage({ id: '1', createdAt: at(1) }), aMessage({ id: '2', createdAt: at(2) })];
  const tried: string[] = [];
  const run = await watch([messages, []], { once: true, deliver: async ({ id }) => { tried.push(id); if (tried.length === 2) throw new Error('busy'); } });
  assert.deepEqual(tried, ['1', '2', '2']);
  assert.deepEqual(run.result.map(({ id }) => id), ['1', '2']);
});

test('stops with an error that says where to continue instead of dropping a message', async () => {
  const message = aMessage({ id: '1', createdAt: at(1) });
  let calls = 0;
  await assert.rejects(watch([[message], [], [], []], { deliver: async () => { calls++; throw new Error('broken'); } }), (error: unknown) => {
    assert.ok(error instanceof CliError);
    assert.match(error.message, /Message 1 was not delivered.*--since 2026-01-01T10:00:59\.999Z/);
    assert.deepEqual(error.details, { conversationId: message.conversationId, messageId: '1', since: '2026-01-01T10:00:59.999Z' });
    return true;
  });
  assert.equal(calls, 3);

  calls = 0;
  const gone = new CliError('usage', 'The program could not be started.');
  await assert.rejects(watch([[message], []], { deliver: async () => { calls++; throw gone; } }), { code: 'usage', message: /could not be started/ });
  assert.equal(calls, 1);
});
