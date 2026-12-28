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
  /** Hands one message over. A rejection is retried on the next passes. */
  deliver: (message: Message) => Promise<void>;
  /** Only messages created after this instant. */
  after: string;
  selfId: string | null;
  conversationId?: string;
  senderId?: string;
  /** Text the message must have, ignoring case and accents. */
  contains?: string;
  /** Stop after the first pass that delivered something. */
  once: boolean;
  intervalSeconds: number;
  sleep: SyncSleep;
  signal: AbortSignal;
  log: (message: string) => void;
}

/**
 * Syncs in a loop and delivers each matching message once, oldest first. Reads the store instead of
 * sync events, so messages stored by another sync, or before a restart (`after`), are not missed.
 */
export async function runWatch({ db, sync, deliver, after, contains, once, intervalSeconds, sleep, signal, log, ...filter }: WatchOptions): Promise<Message[]> {
  const wanted = contains === undefined ? '' : fold(contains);
  const settled = new Set<string>();
  const attempts = new Map<string, number>();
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
      } catch (error) {
        const attempt = (attempts.get(key) ?? 0) + 1;
        attempts.set(key, attempt);
        const last = attempt >= MAX_DELIVERY_ATTEMPTS;
        if (last) settled.add(key);
        log(`Delivery of message ${message.id} failed (${attempt}/${MAX_DELIVERY_ATTEMPTS})${last ? '; giving up' : ''}: ${error instanceof Error ? error.message : 'unknown error'}`);
      }
    }
    if (once && delivered.length > 0) break;
    if (!signal.aborted) await sleep(delay, signal);
  }
  return once ? delivered : [];
}

function fold(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}
