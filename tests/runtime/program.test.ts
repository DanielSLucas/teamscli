import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCommand } from '../../src/runtime/exec.ts';
import { openProgram } from '../../src/runtime/program.ts';

function directory(t: { after: (fn: () => void) => void }): string {
  const dir = mkdtempSync(join(tmpdir(), 'teamscli-program-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('a JavaScript program gets the input on stdin, without a shebang or executable bit', async (t) => {
  const dir = directory(t);
  const file = join(dir, 'save.mjs');
  const output = join(dir, 'out.json');
  writeFileSync(file, `import { writeFileSync } from 'node:fs';
import { text } from 'node:stream/consumers';
writeFileSync(${JSON.stringify(output)}, await text(process.stdin));
`, { mode: 0o600 });
  await openProgram(file, runCommand)('{"text":"olá"}');
  assert.equal(readFileSync(output, 'utf8'), '{"text":"olá"}');
});

test('a program that fails is a plain error with its stderr', async (t) => {
  const file = join(directory(t), 'fail.mjs');
  writeFileSync(file, "console.error('agent is away'); process.exitCode = 3;");
  await assert.rejects(openProgram(file, runCommand)(''), { name: 'Error', message: 'the program exited with 3. agent is away' });
});

test('a program that cannot run is a usage error, before the first message when possible', async (t) => {
  const dir = directory(t);
  assert.throws(() => openProgram(join(dir, 'missing'), runCommand), { code: 'usage', message: /not found/ });
  assert.throws(() => openProgram(dir, runCommand), { code: 'usage', message: /Not a file/ });
  const file = join(dir, 'notify');
  writeFileSync(file, 'x', { mode: 0o600 });
  // Windows has no executable bit.
  if (process.platform !== 'win32') assert.throws(() => openProgram(file, runCommand), { code: 'usage', message: /permissions/ });
  const script = join(dir, 'a.js');
  writeFileSync(script, '');
  const run = openProgram(script, () => Promise.reject(Object.assign(new Error('spawn'), { code: 'EACCES' })));
  await assert.rejects(run(''), { code: 'usage', message: /could not be started \(EACCES\)/ });
});
