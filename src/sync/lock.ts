import { closeSync, mkdirSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CliError } from '../errors.ts';

const LOCK_NAME = 'sync.lock';

const WAIT_STEP_MS = 500;
const WAIT_STEPS = 30;

/** Acquires the per-account sync lock, waiting up to 15 seconds for a holder such as `watch`, which takes it for one pass at a time. */
export async function acquireSyncLock(
  accountDir: string,
  { sleep, log, signal }: { sleep: (ms: number, signal?: AbortSignal) => Promise<void>; log: (message: string) => void; signal: AbortSignal },
): Promise<() => void> {
  for (let step = 0; ; step++) {
    const release = tryAcquireSyncLock(accountDir);
    if (release) return release;
    if (step === WAIT_STEPS || signal.aborted) {
      throw new CliError('usage', 'Another sync is already running for this account. Stop it before starting another sync.');
    }
    if (step === 0) log(`Another sync is running for this account; waiting up to ${WAIT_STEP_MS * WAIT_STEPS / 1000} seconds for it.`);
    await sleep(WAIT_STEP_MS, signal);
  }
}

/** Acquires the per-account sync lock and returns an idempotent release function, or null while another process holds it. */
export function tryAcquireSyncLock(accountDir: string): (() => void) | null {
  mkdirSync(accountDir, { recursive: true, mode: 0o700 });
  const path = join(accountDir, LOCK_NAME);
  const pid = String(process.pid);

  for (;;) {
    let fd: number | null = null;
    let created = false;
    try {
      fd = openSync(path, 'wx', 0o600);
      created = true;
      writeFileSync(fd, `${pid}\n`);
      closeSync(fd);
      fd = null;
      break;
    } catch (error) {
      if (fd !== null) {
        try { closeSync(fd); } catch {}
      }
      if (created) {
        try { unlinkSync(path); } catch (unlinkError) {
          if ((unlinkError as NodeJS.ErrnoException).code !== 'ENOENT') throw unlinkError;
        }
      }
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      if (isOwnerAlive(path)) return null;
      try {
        unlinkSync(path);
      } catch (unlinkError) {
        if ((unlinkError as NodeJS.ErrnoException).code !== 'ENOENT') throw unlinkError;
      }
    }
  }

  let released = false;
  return () => {
    if (released) return;
    released = true;
    try {
      if (readFileSync(path, 'utf8').trim() === pid) unlinkSync(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  };
}

function isOwnerAlive(path: string): boolean {
  let contents: string;
  try {
    contents = readFileSync(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
  const owner = Number(contents.trim());
  if (!Number.isSafeInteger(owner) || owner < 1) return false;
  try {
    process.kill(owner, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}
