/**
 * For `training/update.py changes`: reads the sheets that people checked as the app does now, and lists
 * every move that they would still have to correct, with what the reader saw in its cell.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { gameFromMoves } from '../src/core/chess/game';
import { inkReading, mostLikelyText } from '../src/core/recognition/ink-reading';
import { UNREAD } from '../src/core/recognition/reading';
import { cellId, type SharedSheet } from '../src/core/scoresheet/shared-sheet';
import { ScoresheetPipeline } from '../src/services/scoresheet/pipeline';
import { loadOpenCv } from '../tests/services/load-opencv';
import { review } from './compare';
import { readWithModel } from './model';
import { openPhoto } from './open-photo';

const FOLDER = 'scoresheets/incoming';
const files = existsSync(FOLDER) ? readdirSync(FOLDER).filter((name) => name.endsWith('.pgm')) : [];

it.skipIf(!process.env['CHANGES'] || files.length === 0)('compares checked sheets with what the app reads', async () => {
  const pipeline = new ScoresheetPipeline(await loadOpenCv());
  for (const file of files) {
    const path = `${FOLDER}/${file.slice(0, -4)}`;
    const sheet = JSON.parse(readFileSync(`${path}.json`, 'utf8')) as SharedSheet;
    if (sheet.result === 'wrong' || !sheet.form) continue;
    const { cells } = openPhoto(pipeline, `${path}.pgm`, { form: sheet.form, corners: sheet.corners });
    const written = cells.filter((cell) => cell.written);
    const scores = await readWithModel(written.map(({ image }) => image));
    const scoreOf = new Map(written.map((cell, index) => [cell, scores[index] ?? new Float32Array()]));
    const entries = cells.map((cell) => {
      const own = scoreOf.get(cell);
      return { reading: own ? inkReading(own) : UNREAD, written: cell.written };
    });
    const found = await review(gameFromMoves(sheet.moves), [{ entries, notation: sheet.notation }]);
    const cellOf = new Map(Object.entries(sheet.cells).map(([cell, ply]) => [ply, cell]));
    const textOf = new Map(
      [...scoreOf].map(([{ number, side }, own]) => [cellId(number, side), mostLikelyText(own)] as const),
    );
    const wrong = found.wrong.map((move) => {
      const cell = cellOf.get(move.ply) ?? null;
      return { ...move, cell, reads: (cell !== null && textOf.get(cell)) || '' };
    });
    writeFileSync(`${path}.changes.json`, JSON.stringify({ ...found, wrong }));
  }
  pipeline.close();
});
