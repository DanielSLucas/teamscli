import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { svgToPng } from '../../src/runtime/svg.ts';

test('svgToPng returns what rsvg-convert wrote and removes the temporary file', async () => {
  let output = '';
  const png = await svgToPng('icon.svg', async (command, args) => {
    assert.equal(command, 'rsvg-convert');
    output = args[args.indexOf('--output') + 1]!;
    writeFileSync(output, 'png-bytes');
    return { stdout: '', stderr: '', code: 0 };
  });
  assert.equal(Buffer.from(png).toString(), 'png-bytes');
  assert.equal(existsSync(output), false);
});

test('svgToPng explains a missing converter and an invalid file', async () => {
  await assert.rejects(svgToPng('icon.svg', () => Promise.reject(new Error('ENOENT'))), /install rsvg-convert/);
  await assert.rejects(svgToPng('icon.svg', async () => ({ stdout: '', stderr: '', code: 1 })), /could not read the SVG/);
});
