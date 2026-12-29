/**
 * Not a measurement: cuts the sheets that measure/sheets.json has for training into cells, just
 * as the app does, for training/train.py. `sheet-N.train.json` says what is written in them.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { ScoresheetPipeline } from '../src/services/scoresheet/pipeline';
import { loadOpenCv } from '../tests/services/load-opencv';
import { openPhoto, type Grid } from './open-photo';
import { sheetsFor } from './record';

const names = existsSync('scoresheets') ? sheetsFor('train').map((n) => `sheet-${n}`) : [];

it.skipIf(names.length === 0)('cuts out the cells to train on', async () => {
  const pipeline = new ScoresheetPipeline(await loadOpenCv());
  const pixels: Buffer[] = [];
  const cells: { sheet: string; id: string; text: string; width: number; height: number }[] = [];
  for (const sheet of names) {
    const { written, grid } = JSON.parse(readFileSync(`scoresheets/${sheet}.train.json`, 'utf8')) as {
      written: Record<string, string>;
      grid?: Grid;
    };
    const reading = openPhoto(pipeline, `scoresheets/${sheet}.pgm`, grid);
    expect(reading.detected).toBe(true);
    for (const [id, text] of Object.entries(written)) {
      const side = id.endsWith('w') ? 'white' : 'black';
      const cell = reading.cells.find((own) => own.number === parseInt(id) && own.side === side);
      if (!cell) throw new Error(`${sheet} has no cell ${id}`);
      const { width, height, data } = cell.image;
      cells.push({ sheet, id, text, width, height });
      pixels.push(Buffer.from(data));
    }
  }
  pipeline.close();
  mkdirSync('training/data', { recursive: true });
  writeFileSync('training/data/own.json', JSON.stringify(cells));
  writeFileSync('training/data/own.raw', Buffer.concat(pixels));
});
