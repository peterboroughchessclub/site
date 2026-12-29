/**
 * Not a measurement: helps `training/update.py review` to check the sheets that people sent. It cuts
 * out their cells as the app does, and says what the reader sees in each.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { gameFromMoves } from '../src/core/chess/game';
import { mostLikelyText } from '../src/core/recognition/ink-reading';
import { cellId, type SharedSheet } from '../src/core/scoresheet/shared-sheet';
import { ScoresheetPipeline } from '../src/services/scoresheet/pipeline';
import { loadOpenCv } from '../tests/services/load-opencv';
import { readWithModel } from './model';
import { openPhoto } from './open-photo';

const FOLDER = 'scoresheets/incoming';

it.skipIf(!process.env['INCOMING'] || !existsSync(FOLDER))('cuts out the cells of new sheets', async () => {
  const pipeline = new ScoresheetPipeline(await loadOpenCv());
  for (const file of readdirSync(FOLDER).filter((name) => name.endsWith('.pgm'))) {
    const path = `${FOLDER}/${file.slice(0, -4)}`;
    const sheet = JSON.parse(readFileSync(`${path}.json`, 'utf8')) as SharedSheet;
    const reading = openPhoto(pipeline, `${path}.pgm`, sheet);
    const held = reading.cells.flatMap(({ number, side, image }) => {
      const id = cellId(number, side);
      const move = sheet.moves[sheet.cells[id] ?? -1];
      return move ? [{ id, move, image }] : [];
    });
    const texts = (await readWithModel(held.map(({ image }) => image))).map(mostLikelyText);
    const cells = held.map(({ id, move, image: { width, height } }, index) => {
      const reads = texts[index] ?? '';
      return { id, move, reads, odd: sheet.unlike.includes(id) || plain(reads) !== plain(move), width, height };
    });
    writeFileSync(`${path}.cells.json`, JSON.stringify({ problem: problemWith(sheet, held.length), cells }));
    writeFileSync(`${path}.cells.raw`, Buffer.concat(held.map(({ image }) => image.data)));
  }
  pipeline.close();
});

/** What people leave out or write in another way is no reason to look twice. */
const plain = (text: string) => text.replace(/[x+#=\s-]/g, '').replaceAll('0', 'O');

function problemWith({ moves, cells }: SharedSheet, found: number): string | null {
  if (found !== Object.keys(cells).length) return 'Some of its cells are not on this form.';
  try {
    gameFromMoves(moves);
    return null;
  } catch (error) {
    return `The game is not legal: ${String(error)}`;
  }
}
