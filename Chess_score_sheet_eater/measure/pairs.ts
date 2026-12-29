/**
 * How much a second sheet helps, on real games recorded by both players. They come from the
 * training data, but were kept out of training. `training/pairs.py` prepares them.
 */
import { existsSync, readFileSync } from 'node:fs';
import { gameFromMoves, type Game } from '../src/core/chess/game';
import { parseFen } from '../src/core/chess/position';
import { inkReading } from '../src/core/recognition/ink-reading';
import { textReading } from '../src/core/recognition/text-score';
import { UNREAD, type CellReading } from '../src/core/recognition/reading';
import { reconstruct, type WrittenSheet } from '../src/core/reconstruction/reconstruct';
import { review, reviewRow, type Review } from './compare';

interface Sheet {
  readonly page: string;
  readonly cells: readonly { number: number; side: 'white' | 'black'; label: string; scores: string }[];
}

const PAIRS = 'training/data/pairs.json';

/** One part of the pairs, so that several files can share the work. */
export async function measurePairs(part: number, parts: number): Promise<void> {
  if (!existsSync(PAIRS)) return;
  const all = JSON.parse(readFileSync(PAIRS, 'utf8')) as [Sheet, Sheet][];
  const pairs = all.filter((_, index) => index % parts === part);
  const table: Record<string, Record<string, string | number>> = {};
  const reviews: Record<'first' | 'second' | 'together', Review[]> = { first: [], second: [], together: [] };
  const written: WrittenSheet[][] = [];

  for (const [a, b] of pairs) {
    const name = `${a.page} + ${b.page}`;
    const game = gameOf(a, b);
    if (!game) {
      console.log(`${name}: the right moves are not known`);
      continue;
    }
    const sheets = [toSheet(a), toSheet(b)];
    written.push(sheets);
    const [first, second, together] = await Promise.all(
      [sheets.slice(0, 1), sheets.slice(1), sheets].map((own) => review(game, own)),
    );
    if (!first || !second || !together) continue;
    reviews.first.push(first);
    reviews.second.push(second);
    reviews.together.push(together);
    table[name] = {
      moves: game.moves.length,
      first: first.corrections,
      second: second.corrections,
      together: together.corrections,
      conflict: conflict(sheets),
    };
  }
  console.table(table);
  console.table(Object.fromEntries(Object.entries(reviews).map(([key, own]) => [key, reviewRow(own)])));

  const wrong = written.map(([first], index) => {
    const [, other] = written[(index + 1) % written.length] ?? [];
    return first && other ? conflict([first, other]) : '-';
  });
  console.log('Conflict between sheets of different games:', wrong.join('  '));
}

function conflict(sheets: readonly WrittenSheet[]): string {
  return reconstruct(START, sheets).conflict.toFixed(2);
}

const START = parseFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');

/**
 * Nobody recorded the moves really played, and most players made a slip somewhere. But the
 * labels say what each of them wrote, as read by a person. If a legal game agrees with one
 * of the two at every move, that is it. The model has no part in this.
 */
function gameOf(a: Sheet, b: Sheet): Game | null {
  const labelled = [a, b].map((sheet) =>
    toSheet(sheet, ({ label }) => textReading(label.replace(/0/g, 'O'))),
  );
  const { moves, unused } = reconstruct(START, labelled);
  const isCertain = moves.every(({ matchesInk }) => matchesInk) && unused.length === 0;
  return isCertain ? gameFromMoves(moves.map(({ san }) => san)) : null;
}

type Cell = Sheet['cells'][number];

function toSheet({ cells }: Sheet, readingOf: (cell: Cell) => CellReading = readScores): WrittenSheet {
  const last = Math.max(...cells.map(({ number }) => number));
  const entries = Array.from({ length: last * 2 }, (_, index) => {
    const side = index % 2 === 0 ? 'white' : 'black';
    const cell = cells.find((own) => own.number === Math.floor(index / 2) + 1 && own.side === side);
    if (!cell) return { reading: UNREAD, written: false };
    return { reading: readingOf(cell), written: true };
  });
  return { entries, notation: 'algebraic' };
}

function readScores({ scores }: Cell): CellReading {
  const bytes = Uint8Array.from(Buffer.from(scores, 'base64'));
  return inkReading(new Float32Array(bytes.buffer));
}
