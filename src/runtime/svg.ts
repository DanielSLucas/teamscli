import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { CliError } from '../errors.ts';
import type { Exec } from './exec.ts';

/** Converts an SVG to a PNG of up to 128x128 with `rsvg-convert` (librsvg): Teams stores SVGs but cannot show them. */
export async function svgToPng(path: string, exec: Exec): Promise<Uint8Array<ArrayBuffer>> {
  const dir = mkdtempSync(join(tmpdir(), 'teamscli-svg-'));
  try {
    const output = join(dir, 'image.png');
    const { code } = await exec('rsvg-convert', ['--width', '128', '--height', '128', '--keep-aspect-ratio', '--output', output, resolve(path)]).catch(() => {
      throw new CliError('usage', 'Teams does not show SVG images; install rsvg-convert (librsvg) so they can be converted, or pass a PNG.');
    });
    if (code !== 0) throw new CliError('usage', 'rsvg-convert could not read the SVG file.');
    return new Uint8Array(readFileSync(output));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
