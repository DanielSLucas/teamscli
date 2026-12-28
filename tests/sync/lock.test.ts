import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CliError } from '../../src/errors.ts';
import { acquireSyncLock, tryAcquireSyncLock } from '../../src/sync/lock.ts';

test('is refused to a second caller, reclaims an orphaned pid, and releases the lock', () => {
  const accountDir = mkdtempSync(join(tmpdir(), 'teamscli-lock-'));
  const path = join(accountDir, 'sync.lock');
  try {
    const release = tryAcquireSyncLock(accountDir)!;
    assert.equal(tryAcquireSyncLock(accountDir), null);
    release();
    assert.equal(existsSync(path), false);

    writeFileSync(path, '2147483647\n', { mode: 0o600 });
    const releaseRecovered = tryAcquireSyncLock(accountDir)!;
    assert.equal(readFileSync(path, 'utf8').trim(), String(process.pid));
    releaseRecovered();
    assert.equal(existsSync(path), false);
  } finally {
    rmSync(accountDir, { recursive: true, force: true });
  }
});

test('waits for a holder that releases the lock, and gives up on one that does not', async () => {
  const accountDir = mkdtempSync(join(tmpdir(), 'teamscli-lock-'));
  try {
    const holder = tryAcquireSyncLock(accountDir)!;
    const logs: string[] = [];
    let waits = 0;
    const options = { log: (line: string) => void logs.push(line), signal: new AbortController().signal };
    await assert.rejects(
      acquireSyncLock(accountDir, { ...options, sleep: async () => void waits++ }),
      (error: unknown) => error instanceof CliError && error.code === 'usage' && error.message.includes('Another sync is already running'),
    );
    assert.equal(waits, 30);
    assert.equal(logs.length, 1);

    const release = await acquireSyncLock(accountDir, { ...options, sleep: async () => holder() });
    assert.equal(tryAcquireSyncLock(accountDir), null);
    release();
  } finally {
    rmSync(accountDir, { recursive: true, force: true });
  }
});
