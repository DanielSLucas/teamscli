import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runTestCli } from '../helpers/cli.ts';

test('watch asks for a filter, a destination and valid values before any request', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'teamscli-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const run = async (...args: string[]) => {
    const { code, stdout } = await runTestCli(['--store', home, '--json', 'watch', ...args]);
    return { code, message: JSON.parse(stdout).error.message as string };
  };
  assert.match((await run('--once')).message, /--contains, --chat or --from/);
  assert.match((await run('--contains', '@bot')).message, /--once, --exec FILE or --events/);
  assert.match((await run('--contains', ' ', '--once')).message, /--contains must not be empty/);
  assert.match((await run('--contains', '@bot', '--once', '--interval', '0')).message, /--interval/);
  assert.match((await run('--contains', '@bot', '--once', '--since', 'yesterday')).message, /--since/);
  assert.match((await run('--contains', '@bot', '--exec', join(home, 'missing.mjs'))).message, /Program not found/);
  const missing = await run('--contains', '@bot', '--once');
  assert.equal(missing.code, 5);
  assert.match(missing.message, /teamscli sync/);
});
