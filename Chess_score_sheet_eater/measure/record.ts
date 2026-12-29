/** Reads measure/sheets.json, and refuses it if it breaks the rules written there. */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import type { FormId } from '../src/core/scoresheet/layout';

export type Use = 'test' | 'train' | 'none';

export interface SheetRecord {
  readonly use: Use;
  readonly form: FormId | null;
  readonly writer: string | null;
  readonly verified: string | null;
  readonly permission: string | null;
}

export type SheetRecords = Readonly<Record<string, SheetRecord>>;

export function readRecords(): SheetRecords {
  const { sheets } = JSON.parse(readFileSync('measure/sheets.json', 'utf8')) as { sheets: SheetRecords };
  const mistakes = findMistakes(sheets, existsSync('scoresheets') ? readdirSync('scoresheets') : null);
  if (mistakes.length > 0) throw new Error(`measure/sheets.json: ${mistakes.join('; ')}`);
  return sheets;
}

/** The numbers of the sheets with this use. */
export function sheetsFor(use: Use): number[] {
  return Object.entries(readRecords()).flatMap(([n, sheet]) => (sheet.use === use ? [Number(n)] : []));
}

/** @param files what is in the scoresheets folder, or null on a computer without it */
export function findMistakes(sheets: SheetRecords, files: readonly string[] | null): string[] {
  const mistakes: string[] = [];
  const uses = new Map<string, Use>();
  for (const [n, { use, writer }] of Object.entries(sheets)) {
    if (writer !== null && use !== 'none') {
      const before = uses.get(writer);
      if (before && before !== use) mistakes.push(`writer ${writer} is used both to train and to test`);
      uses.set(writer, use);
    }
    if (files?.includes(`sheet-${n}.pgn`) && use !== 'test') mistakes.push(`sheet ${n} has a .pgn but is not for testing`);
    if (files?.includes(`sheet-${n}.train.json`) && use !== 'train') {
      mistakes.push(`sheet ${n} has a .train.json but is not for training`);
    }
  }
  for (const file of files ?? []) {
    const n = /^sheet-(\d+)\.pgm$/.exec(file)?.[1];
    if (n && !(n in sheets)) mistakes.push(`sheet ${n} is missing`);
  }
  return mistakes;
}
