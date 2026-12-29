/** The whole path on one real sheet: photo, cells, readings, game, and then a user's corrections. */
import { parseFen } from '../src/core/chess/position';
import { inkReading, mostLikelyText } from '../src/core/recognition/ink-reading';
import { OCR_GARBLED } from './ocr';
import { UNREAD, type CellReading } from '../src/core/recognition/reading';
import { textReading } from '../src/core/recognition/text-score';
import { chooseNotation, reconstruct } from '../src/core/reconstruction/reconstruct';
import type { GrayImage } from '../src/core/scoresheet/image';
import { review, reviewRow } from './compare';
import { readWithModel } from './model';
import { loadSheets, type KnownSheet } from './sheets';
import { startTesseract } from './tesseract';

/** Tesseract does not change, so `READER=model npm run measure` leaves it out. */
export async function measureGame(number: number): Promise<void> {
  const [sheet] = await loadSheets(number);
  if (!sheet) return;
  const written = sheet.allCells.filter((cell) => cell.written).map((cell) => cell.image);
  const table: Record<string, Record<string, string | number>> = {};

  if (process.env['READER'] !== 'model') {
    const tesseract = await startTesseract({ insideOnly: true, chessCharactersOnly: true, workers: 1 });
    const texts = await Promise.all(written.map((image) => tesseract.read(image)));
    await tesseract.stop();
    table['Tesseract'] = await play(sheet, written, texts.map((text) => textReading(text, OCR_GARBLED)));
  }

  const scores = await readWithModel(written);
  table['Our model'] = await play(sheet, written, scores.map(inkReading));
  if (process.env['SHOW_TEXT']) {
    const texts = new Map(written.map((image, index) => [image, mostLikelyText(scores[index] ?? new Float32Array())]));
    console.log(sheet.cells.map(({ id, san, image }) => `${id} ${san}→${texts.get(image)}`).join('  '));
  }
  console.log(sheet.name);
  console.table(table);
}

async function play(sheet: KnownSheet, written: readonly GrayImage[], readings: readonly CellReading[]) {
  const entries = sheet.allCells.map((cell) => ({
    reading: readings[written.indexOf(cell.image)] ?? UNREAD,
    written: cell.written,
  }));
  const start = parseFen(sheet.game.startFen);
  const notation = chooseNotation(start, entries);
  const { moves } = reconstruct(start, [{ entries, notation }]);
  const sure = moves.filter(({ probability, matchesInk }) => probability >= 0.9 && matchesInk);
  return {
    notation: notation === sheet.notation ? 'right' : 'wrong',
    'sure at first': `${Math.round((100 * sure.length) / moves.length)}%`,
    'moves too many': moves.length - sheet.game.moves.length,
    ...reviewRow([await review(sheet.game, [{ entries, notation: sheet.notation }])]),
  };
}
