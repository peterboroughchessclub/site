/**
 * Real scoresheets with their correct moves, from the git-ignored `scoresheets` folder:
 *
 * - `sheet-1.pgm`: the photo, upright and in greyscale
 * - `sheet-1.pgn`: the moves really played
 * - `sheet-1.json`: the notation used, and any cells that do not simply hold their own move
 *
 * Only those that measure/sheets.json has for testing.
 */
import { readFileSync } from 'node:fs';
import type { Notation } from '../src/core/recognition/notation';
import type { GrayImage } from '../src/core/scoresheet/image';
import { fenAtPly, type Game } from '../src/core/chess/game';
import { importPgn } from '../src/core/chess/pgn';
import { ScoresheetPipeline, type MoveCell } from '../src/services/scoresheet/pipeline';
import { loadOpenCv } from '../tests/services/load-opencv';
import { openPhoto, type Grid } from './open-photo';
import { sheetsFor } from './record';

interface Notes {
  readonly notation: Notation;
  /** Where the blocks are, for sheets saved by the app. Otherwise they are looked for. */
  readonly grid?: Grid;
  /** Cells holding a move from elsewhere, such as `"3w": "3b"`. */
  readonly moved?: Readonly<Record<string, string>>;
  /** Cells that cannot be judged, with the reason. */
  readonly skip?: Readonly<Record<string, string>>;
}

export interface KnownCell {
  /** Such as "12w" for White's 12th move. */
  readonly id: string;
  readonly image: GrayImage;
  /** The position before the move. */
  readonly fen: string;
  readonly san: string;
}

export interface KnownSheet {
  readonly name: string;
  readonly notation: Notation;
  readonly game: Game;
  /** Every cell on the sheet, in reading order. */
  readonly allCells: readonly MoveCell[];
  /** Those whose correct move is known. */
  readonly cells: readonly KnownCell[];
  readonly skipped: Readonly<Record<string, string>>;
}

/** All the sheets, or only one of them. */
export async function loadSheets(only?: number): Promise<KnownSheet[]> {
  const pipeline = new ScoresheetPipeline(await loadOpenCv());
  const sheets: KnownSheet[] = [];
  for (const n of sheetsFor('test')) {
    if (only !== undefined && n !== only) continue;
    const path = `scoresheets/sheet-${n}`;
    const notes = JSON.parse(readFileSync(`${path}.json`, 'utf8')) as Notes;
    const imported = importPgn(readFileSync(`${path}.pgn`, 'utf8'));
    if (!imported.ok) throw new Error(`${path}.pgn: ${imported.error}`);
    const { game } = imported;
    const skipped = notes.skip ?? {};

    const reading = openPhoto(pipeline, `${path}.pgm`, notes.grid);
    const cells = reading.cells.flatMap(({ number, side, image }): KnownCell[] => {
      const id = `${number}${side === 'white' ? 'w' : 'b'}`;
      const ply = plyOf(notes.moved?.[id] ?? id);
      const move = game.moves[ply];
      if (!move || id in skipped) return [];
      return [{ id, image, fen: fenAtPly(game, ply), san: move.san }];
    });
    sheets.push({ name: `sheet-${n}`, notation: notes.notation, game, allCells: reading.cells, cells, skipped });
  }
  pipeline.close();
  return sheets;
}

function plyOf(id: string): number {
  return (parseInt(id) - 1) * 2 + (id.endsWith('b') ? 1 : 0);
}
