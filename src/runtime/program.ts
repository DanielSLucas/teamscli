import { accessSync, constants, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { CliError } from '../errors.ts';
import type { Exec } from './exec.ts';

/**
 * A user's program that receives `input` on stdin. Checks the file right away, so a wrong path fails before any work.
 * The returned function throws a CliError when the program cannot start (trying again is pointless) and a plain Error
 * when it ran and failed. JavaScript files run with this Node: Windows has no shebang.
 */
export function openProgram(file: string, exec: Exec): (input: string) => Promise<void> {
  const path = resolve(file);
  const script = /\.[cm]?js$/i.test(path);
  try {
    if (!statSync(path).isFile()) throw new CliError('usage', `Not a file: ${file}.`);
    accessSync(path, script ? constants.R_OK : constants.X_OK);
  } catch (error) {
    if (error instanceof CliError) throw error;
    const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
    throw new CliError('usage', missing ? `Program not found: ${file}.` : `The program cannot be executed: ${file}. Check its permissions.`);
  }

  return async (input) => {
    const { code, stderr } = await (script ? exec(process.execPath, [path], input) : exec(path, [], input)).catch((error: NodeJS.ErrnoException) => {
      throw new CliError('usage', `The program could not be started (${error.code ?? 'unknown error'}): ${file}.`);
    });
    if (code !== 0) throw new Error(`the program exited with ${code}. ${stderr.trim().slice(0, 300)}`.trim());
  };
}
