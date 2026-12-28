import type { DatabaseSync } from 'node:sqlite';
import { CliError } from '../errors.ts';
import type { Message } from '../models.ts';
import { listIncomingMessages } from '../store/messages.ts';
import type { SyncSleep } from './runner.ts';

const MAX_DELIVERY_ATTEMPTS = 3;
const MAX_BACKOFF_MS = 5 * 60 * 1000;

export interface WatchOptions {
  db: DatabaseSync;
  /** One sync pass. It may do nothing when another process is already syncing: the store is read either way. */
  sync: () => Promise<void>;
  /** Hands one message over. A CliError stops the watch; any other rejection is retried on the next passes, then stops it too. */
  deliver: (message: Message) => Promise<void>;
  /** Only messages created after this instant. */
  after: string;
  selfId: string | null;
  conversationId?: string;
  senderId?: string;
  /** Text the message must have, ignoring case and accents. */
  contains?: string;
  /** Stop after the first pass that delivered something, once nothing is left to retry. */
  once: boolean;
  intervalSeconds: number;
  sleep: SyncSleep;
  signal: AbortSignal;
  log: (message: string) => void;
}

/**
 * Syncs in a loop and delivers each matching message once, oldest first. Reads the store instead of
 * sync events, so messages stored by another sync, or before a restart (`after`), are not missed.
 * A message that cannot be delivered holds the newer ones back and ends the watch with an error: dropping it would go unnoticed.
 */
export async function runWatch({ db, sync, deliver, after, contains, once, intervalSeconds, sleep, signal, log, ...filter }: WatchOptions): Promise<Message[]> {
  const wanted = contains === undefined ? '' : fold(contains);
  const settled = new Set<string>();
  /** The message being retried, if any. */
  let failing: { key: string; attempts: number } | null = null;
  const delivered: Message[] = [];
  let failures = 0;

  while (!signal.aborted) {
    let delay = intervalSeconds * 1000;
    try {
      await sync();
      failures = 0;
    } catch (error) {
      // A listener has to outlive network drops; only a login that must be redone stops it.
      if (!(error instanceof CliError) || (error.code !== 'remote' && error.code !== 'rate_limited')) throw error;
      delay = Math.max(delay, Math.min(delay * 2 ** failures++, MAX_BACKOFF_MS));
      log(`Watch warning: ${error.code}; retrying in ${Math.ceil(delay / 1000)} seconds.`);
    }

    for (const message of listIncomingMessages(db, { after, ...filter })) {
      if (signal.aborted) break;
      const key = `${message.conversationId}\n${message.id}`;
      if (settled.has(key) || !fold(message.text).includes(wanted)) continue;
      try {
        await deliver(message);
        settled.add(key);
        delivered.push(message);
        failing = null;
      } catch (error) {
        const attempts: number = failing?.key === key ? failing.attempts + 1 : 1;
        failing = { key, attempts };
        log(`Delivery of message ${message.id} failed (${attempts}/${MAX_DELIVERY_ATTEMPTS}): ${error instanceof Error ? error.message : 'unknown error'}`);
        if (error instanceof CliError || attempts >= MAX_DELIVERY_ATTEMPTS) throw undelivered(message, error);
        break;
      }
    }
    if (once && delivered.length > 0 && failing === null) break;
    if (!signal.aborted) await sleep(delay, signal);
  }
  return once ? delivered : [];
}

function undelivered({ conversationId, id, createdAt }: Message, cause: unknown): CliError {
  const since = new Date(Date.parse(createdAt) - 1).toISOString();
  const reason = cause instanceof CliError ? cause.message : `It failed ${MAX_DELIVERY_ATTEMPTS} times.`;
  return new CliError(
    cause instanceof CliError ? cause.code : 'internal',
    `Message ${id} was not delivered, so the watch stopped. ${reason} Fix the cause and continue with --since ${since}.`,
    { conversationId, messageId: id, since },
    { cause },
  );
}

function fold(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}
