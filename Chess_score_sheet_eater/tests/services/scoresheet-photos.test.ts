/**
 * Runs the pipeline on real photos in the git-ignored `scoresheets` folder, and is
 * skipped where they do not exist. See docs/architecture.md for how to add one.
 */
import { existsSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ScoresheetPipeline } from '../../src/services/scoresheet/pipeline';
import { contactSheet, encodePng, readPgm } from '../support/images';
import { loadOpenCv } from './load-opencv';

/**
 * Read from the paper by eye. Rows are the last move number written on each side.
 * `extra` are empty cells taken for written ones, because long tails reach into them.
 */
const SHEETS = [
  { file: 'sheet-1', form: 'three-by-20', lastWhite: 16, lastBlack: 16, minFound: 0.85 },
  { file: 'sheet-2', form: 'three-by-20', lastWhite: 49, lastBlack: 48, minFound: 0.8 },
  { file: 'sheet-3', form: 'three-by-20', lastWhite: 47, lastBlack: 48, minFound: 0.85 },
  { file: 'sheet-4', form: 'two-by-27', lastWhite: 42, lastBlack: 42, minFound: 0.85 },
  // Its third block runs off the photo.
  { file: 'sheet-5', form: 'three-by-20', lastWhite: 34, lastBlack: 34, minFound: 0.45 },
  // Badly curled, with artwork behind the grid that joins two blocks together.
  { file: 'sheet-6', form: 'three-by-20', lastWhite: 31, lastBlack: 30, minFound: 0.7, extra: ['32 black'] },
  { file: 'sheet-7', form: 'three-by-20', lastWhite: 47, lastBlack: 47, minFound: 0.95, extra: ['48 white', '48 black'] },
].map((sheet) => ({ extra: [] as string[], ...sheet, path: `scoresheets/${sheet.file}.pgm` }));

describe.each(SHEETS)('$file', { timeout: 30_000 }, ({ file, form, path, lastWhite, lastBlack, minFound, extra }) => {
  it.skipIf(!existsSync(path))('finds every written move', async () => {
    const cv = await loadOpenCv();
    const pipeline = new ScoresheetPipeline(cv);
    const photo = readPgm(path);
    const started = performance.now();
    const { reading } = pipeline.open(photo);
    const tookMs = Math.round(performance.now() - started);
    pipeline.close();

    const expected = (side: string) => (side === 'white' ? lastWhite : lastBlack);
    const wrong = reading.cells
      .filter((cell) => cell.written !== cell.number <= expected(cell.side))
      .map((cell) => `${cell.number} ${cell.side}`);
    const found = reading.blocks.map((block) => Number(block.found.toFixed(2)));
    console.log(file, { tookMs, found, wrong });
    if (process.env['SHEET_DEBUG']) {
      const images = reading.cells.map((cell) => cell.image);
      writeFileSync(`scoresheets/${file}-cells.png`, encodePng(contactSheet(images, 12)));
    }

    expect(reading.detected).toBe(true);
    expect(reading.form.id).toBe(form);
    expect(Math.min(...found)).toBeGreaterThan(minFound);
    expect(wrong).toEqual(extra);
  });
});

// The dotted rules of this form can hardly be seen, and its last block is cut short.
describe.each(['sheet-8', 'incoming/2f034b54e3bdc4afb3a605bd7c91aa5d'])('%s', { timeout: 30_000 }, (file) => {
  const path = `scoresheets/${file}.pgm`;
  it.skipIf(!existsSync(path))('has as many rows as are printed', async () => {
    const pipeline = new ScoresheetPipeline(await loadOpenCv());
    const { reading } = pipeline.open(readPgm(path));
    pipeline.close();
    expect(reading.detected).toBe(true);
    expect(reading.form.blocks.map(({ rows, columns }) => `${rows}x${columns.length - 1}`)).toEqual(['29x2', '29x2', '22x2']);
  });
});
