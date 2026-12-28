import { readIdentity } from '../../auth/identity.ts';
import { CliError } from '../../errors.ts';
import type { Message } from '../../models.ts';
import { runCommand } from '../../runtime/exec.ts';
import { accountDir, databasePath } from '../../runtime/paths.ts';
import { openProgram } from '../../runtime/program.ts';
import { openDatabase } from '../../store/database.ts';
import { resolvePerson } from '../../store/resolve.ts';
import { tryAcquireSyncLock } from '../../sync/lock.ts';
import { BACKFILL_DAYS, runSync } from '../../sync/runner.ts';
import { runWatch } from '../../sync/watch.ts';
import { createTeamsClient } from '../../teams/client.ts';
import type { Command } from '../command.ts';
import { renderMessages } from '../output.ts';
import { resolveConversationTarget, teamsSession } from '../session.ts';

const command: Command<Message[]> = {
  name: 'watch',
  summary: 'Wait for matching messages and hand them to a program or agent',
  usage: '(--contains TEXT | --chat ID | --from PERSON) (--once | --exec FILE | --events) [--since ISO] [--interval S]',
  options: {
    contains: { type: 'string' },
    chat: { type: 'string' },
    from: { type: 'string' },
    once: { type: 'boolean' },
    exec: { type: 'string' },
    since: { type: 'string' },
    interval: { type: 'string' },
  },
  optionHelp: {
    contains: { valueName: 'TEXT', description: 'Only messages with this text, e.g. the name of your agent; ignores case and accents.' },
    chat: { valueName: 'ID', description: 'Only this chat or channel (id, short id or name).' },
    from: { valueName: 'PERSON', description: 'Only messages from this person (id, name or email).' },
    once: { description: 'Print the matching messages and exit.' },
    exec: { valueName: 'FILE', description: 'Run this program for each message, with the message JSON on stdin; stops if it keeps failing.' },
    since: { valueName: 'ISO', description: 'Also deliver messages created after this timestamp (default: now).' },
    interval: { valueName: 'SECONDS', description: 'Wait this many seconds between syncs.' },
  },
  mutates: true,
  async run(ctx, { values }) {
    const contains = text(values.contains, '--contains');
    const chat = text(values.chat, '--chat');
    const from = text(values.from, '--from');
    const exec = text(values.exec, '--exec');
    const once = values.once === true;
    if (contains === undefined && chat === undefined && from === undefined) {
      throw new CliError('usage', 'Choose what to watch: pass --contains, --chat or --from.');
    }
    if (!once && exec === undefined && !ctx.options.events) {
      throw new CliError('usage', 'Choose where messages go: pass --once, --exec FILE or --events.');
    }
    const intervalSeconds = Number(values.interval ?? '30');
    if (!Number.isSafeInteger(intervalSeconds) || intervalSeconds < 1) {
      throw new CliError('usage', '--interval must be a positive integer number of seconds.');
    }
    const since = text(values.since, '--since');
    if (since !== undefined && !Number.isFinite(Date.parse(since))) throw new CliError('usage', '--since must be a valid ISO 8601 timestamp.');
    const after = (since === undefined ? ctx.now() : new Date(since)).toISOString();

    const program = exec === undefined ? null : openProgram(exec, runCommand);

    // Read-only first: a missing store must say "run sync", not start the first backfill here.
    openDatabase(databasePath(ctx.home, ctx.account), { readOnly: true }).close();
    const db = openDatabase(databasePath(ctx.home, ctx.account));
    const controller = new AbortController();
    const onSignal = () => controller.abort();
    process.once('SIGINT', onSignal);
    process.once('SIGTERM', onSignal);
    try {
      const session = teamsSession(ctx);
      let waiting = false;
      const client = createTeamsClient({ fetch: ctx.fetch, session });
      const selfId = readIdentity(ctx.home, ctx.account)?.userId ?? (await session.account()).userId;
      return await runWatch({
        db, after, selfId, contains, once, intervalSeconds,
        ...(chat === undefined ? {} : { conversationId: resolveConversationTarget(ctx, db, chat).id }),
        ...(from === undefined ? {} : { senderId: resolvePerson(db, from).id }),
        signal: controller.signal,
        sleep,
        log: ctx.log,
        sync: async () => {
          // Another sync that holds the lock is already filling the store.
          const release = tryAcquireSyncLock(accountDir(ctx.home, ctx.account));
          if (!release) {
            if (!waiting) ctx.log('Another sync is running for this account; watching what it stores.');
            waiting = true;
            return;
          }
          waiting = false;
          try {
            await runSync({
              db, client, endpoints: await session.endpoints(), days: BACKFILL_DAYS, now: ctx.now, log: () => {}, selfId,
              calendar: false, signal: controller.signal,
              // Fatal errors reach `runWatch`; the others would hide a chat whose messages could not be read.
              emit: ({ type, data }) => {
                if (type === 'sync.error' && !data.fatal) ctx.log(`Watch warning: ${data.message}${data.conversationId === null ? '' : ` Chat: ${data.conversationId}`}`);
              },
            });
          } finally {
            release();
          }
        },
        deliver: async (message) => {
          await program?.(JSON.stringify(message));
          ctx.emit('message.new', message);
        },
      });
    } finally {
      db.close();
      process.off('SIGINT', onSignal);
      process.off('SIGTERM', onSignal);
    }
  },
  render: renderMessages,
};

function text(value: string | boolean | string[] | boolean[] | undefined, name: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !value.trim()) throw new CliError('usage', `${name} must not be empty.`);
  return value;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((done) => {
    if (signal?.aborted) return done();
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', finish);
      done();
    };
    const timer = setTimeout(finish, ms);
    signal?.addEventListener('abort', finish, { once: true });
  });
}

export default command;
