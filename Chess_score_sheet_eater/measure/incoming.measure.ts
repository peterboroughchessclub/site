/**
 * Not a measurement: helps `training/update.py review` to check the sheets that people sent. It cuts
 * out their cells as the app does, and says what the reader sees in each.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { gameFromMoves } from '../src/core/chess/game';
import { mostLikelyText } from '../src/core/recognition/ink-reading';
import { choiceOf } from '../src/core/scoresheet/layout';
import { cellId, type SharedSheet } from '../src/core/scoresheet/shared-sheet';
import { ScoresheetPipeline, type GrayImage } from '../src/services/scoresheet/pipeline';
import { loadOpenCv } from '../tests/services/load-opencv';
import { readWithModel } from './model';
import { openPhoto } from './open-photo';

interface Held {
  readonly id: string;
  /** Null if nobody has read it yet. */
  readonly move: string | null;
  readonly image: GrayImage;
}

const FOLDER = 'scoresheets/incoming';

it.skipIf(!process.env['INCOMING'] || !existsSync(FOLDER))('cuts out the cells of new sheets', async () => {
  const pipeline = new ScoresheetPipeline(await loadOpenCv());
  for (const file of readdirSync(FOLDER).filter((name) => name.endsWith('.pgm'))) {
    const path = `${FOLDER}/${file.slice(0, -4)}`;
    const sheet = JSON.parse(readFileSync(`${path}.json`, 'utf8')) as SharedSheet;
    const reading = openPhoto(pipeline, `${path}.pgm`, sheet.form ? { form: sheet.form, corners: sheet.corners } : undefined);
    // The grid may be found now, although the app could not find it then.
    const grid = reading.detected
      ? { form: choiceOf(reading.form), corners: reading.blocks.map(({ corners }) => corners) }
      : null;
    const rows = grid ? reading.form.blocks.map((block) => block.rows) : [];
    const isWrong = sheet.result === 'wrong';
    const held = reading.cells.flatMap<Held>(({ number, side, image, written }) => {
      const id = cellId(number, side);
      // Nobody knows its moves yet, so whatever is written is shown with what the reader sees.
      if (isWrong) return grid && written ? [{ id, move: null, image }] : [];
      const move = sheet.moves[sheet.cells[id] ?? -1];
      return move ? [{ id, move, image }] : [];
    });
    const texts = (await readWithModel(held.map(({ image }) => image))).map(mostLikelyText);
    const cells = held.map(({ id, move, image: { width, height } }, index) => {
      const reads = texts[index] ?? '';
      if (move === null) return { id, move: reads, reads, odd: false, width, height };
      return { id, move, reads, odd: sheet.unlike.includes(id) || plain(reads) !== plain(move), width, height };
    });
    const problem = isWrong ? null : problemWith(sheet, held.length);
    writeFileSync(`${path}.cells.json`, JSON.stringify({ problem, rows, grid, cells }));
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
