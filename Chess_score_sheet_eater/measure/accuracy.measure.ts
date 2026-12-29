/** `npm run measure`: how often is the correct move found, sheet by sheet? */
import { it } from 'vitest';
import { measure, type Accuracy, type CellResult } from '../src/core/recognition/accuracy';
import { candidatesFor, NOTATIONS, type Notation } from '../src/core/recognition/notation';
import { inkReading, mostLikelyText } from '../src/core/recognition/ink-reading';
import { scoreCandidate, UNREAD, type CellReading } from '../src/core/recognition/reading';
import { editCost, textReading } from '../src/core/recognition/text-score';
import type { GrayImage } from '../src/core/scoresheet/image';
import { readWithModel } from './model';
import { OCR_GARBLED } from './ocr';
import { loadSheets, type KnownCell, type KnownSheet } from './sheets';
import { startTesseract } from './tesseract';

interface Read {
  readonly text: string;
  readonly reading: CellReading;
}

/** Tesseract does not change, so `READER=model npm run measure` leaves it out. */
const READERS: Record<string, (images: readonly GrayImage[]) => Promise<Read[]>> = {
  ...(process.env['READER'] !== 'model' && {
    async Tesseract(images) {
      const tesseract = await startTesseract({ insideOnly: true, chessCharactersOnly: true });
      const texts = await Promise.all(images.map((image) => tesseract.read(image)));
      await tesseract.stop();
      return texts.map((text) => ({ text, reading: textReading(text, OCR_GARBLED) }));
    },
  }),
  async 'Our model'(images) {
    const scores = await readWithModel(images);
    return scores.map((one) => ({ text: mostLikelyText(one), reading: inkReading(one) }));
  },
};

it('measures every recogniser on every sheet', async () => {
  const sheets = await loadSheets();
  if (sheets.length === 0) {
    console.log('No sheets to measure. See measure/sheets.ts for the files needed.');
    return;
  }
  const images = sheets.flatMap((sheet) => sheet.cells.map((cell) => cell.image));
  for (const [name, readAll] of Object.entries(READERS)) {
    const started = performance.now();
    const all = await readAll(images);
    const msPerCell = (performance.now() - started) / images.length;
    const known = new Map(images.map((image, index) => [image, all[index]]));

    console.log(`\n${name} (${msPerCell.toFixed(0)} ms per cell)`);
    console.table(report((image) => known.get(image)?.reading ?? UNREAD, sheets));
    const exact = sheets.flatMap((sheet) =>
      sheet.cells.filter((cell) => isExact(known.get(cell.image)?.text ?? '', cell, sheet.notation)),
    );
    console.log(`Read without a mistake, before any chess knowledge: ${exact.length} of ${images.length}`);
  }
  for (const { name, skipped } of sheets) {
    for (const [id, reason] of Object.entries(skipped)) console.log(`Left out ${name} ${id}: ${reason}`);
  }
});

/** Capital letters, and O for 0, do not count as mistakes. */
function isExact(text: string, { fen, san }: KnownCell, notation: Notation): boolean {
  const plain = (value: string) => value.replace(/\s/g, '').toLowerCase().replaceAll('0', 'o');
  const move = candidatesFor(fen, notation).find((candidate) => candidate.san === san);
  return move?.spellings.some((spelling) => editCost(plain(spelling), plain(text)) < 1) ?? false;
}

type ReadingOf = (image: GrayImage) => CellReading;

function report(read: ReadingOf, sheets: readonly KnownSheet[]) {
  const table: Record<string, Record<string, string | number>> = {};
  const all: CellResult[] = [];
  for (const sheet of sheets) {
    const results = judge(read, sheet.cells, sheet.notation);
    all.push(...results);
    const guess = guessNotation(read, sheet.cells);
    table[sheet.name] = {
      ...row(measure(results)),
      notation: `${guess} (${guess === sheet.notation ? 'right' : 'wrong'})`,
    };
  }
  table['All'] = row(measure(all));
  return table;
}

function judge(
  read: ReadingOf,
  cells: readonly KnownCell[],
  notation: Notation,
): CellResult[] {
  return cells.map(({ image, fen, san }) => {
    const candidates = candidatesFor(fen, notation);
    const correct = candidates.findIndex((candidate) => candidate.san === san);
    const reading = read(image);
    return { scores: candidates.map((candidate) => scoreCandidate(reading, candidate)), correct };
  });
}

/** One person uses one notation, so the whole sheet can vote on which it is. */
function guessNotation(read: ReadingOf, cells: readonly KnownCell[]) {
  const votes = NOTATIONS.map((notation) => {
    const results = judge(read, cells, notation);
    return { notation, total: results.reduce((sum, r) => sum + Math.max(...r.scores), 0) };
  });
  return votes.reduce((best, vote) => (vote.total > best.total ? vote : best)).notation;
}

function row(accuracy: Accuracy) {
  const percent = (value: number) => `${(value * 100).toFixed(0)}%`;
  return {
    cells: accuracy.cells,
    best: percent(accuracy.top1),
    'best 3': percent(accuracy.top3),
    'chance best': percent(accuracy.chance1),
    'chance best 3': percent(accuracy.chance3),
    confidence: `${(accuracy.confidence * 100).toFixed(1)}%`,
  };
}
