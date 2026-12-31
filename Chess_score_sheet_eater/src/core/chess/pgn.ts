import { Chess, DEFAULT_POSITION } from 'chess.js';
import { messageOf } from '../message-of';
import type { Game, GameResult, PlayedMove } from './game';

export type PgnImport =
  | { readonly ok: true; readonly game: Game; readonly warnings: readonly string[] }
  | { readonly ok: false; readonly error: string };

const RESULTS: readonly string[] = ['1-0', '0-1', '1/2-1/2', '*'];
/** Tags represented by dedicated fields on Game. */
const STRUCTURAL_TAGS = new Set(['Result', 'SetUp', 'FEN']);
const TAG_LINE = /^\s*\[\s*\w+\s+"/;

export function importPgn(text: string): PgnImport {
  const games = splitGames(text.replace(/^\uFEFF/, ''));
  const first = games[0];
  if (first === undefined) return { ok: false, error: 'There is no PGN text to import.' };

  const chess = new Chess();
  try {
    chess.loadPgn(first);
  } catch (error) {
    const detail = messageOf(error);
    return { ok: false, error: `This PGN could not be read. ${detail}` };
  }

  const headers = chess.getHeaders();
  const comments = new Map(chess.getComments().map(({ fen, comment }) => [fen, comment]));
  const history = chess.history({ verbose: true });
  const startFen = headers['FEN'] ?? DEFAULT_POSITION;

  if (history.length === 0 && !first.split(/\r?\n/).some((line) => TAG_LINE.test(line))) {
    return { ok: false, error: 'No moves were found in this text.' };
  }

  const moves = history.map(({ san, from, to, color, after }): PlayedMove => {
    const comment = comments.get(after);
    return { san, from, to, color, fenAfter: after, ...(comment && { comment }) };
  });
  const startComment = comments.get(startFen);

  const warnings: string[] = [];
  if (games.length > 1) {
    warnings.push(`The text contains ${games.length} games. Only the first was imported.`);
  }
  if (hasVariations(first)) {
    warnings.push('Side variations were left out. Only the main line was imported.');
  }

  return {
    ok: true,
    warnings,
    game: {
      tags: Object.fromEntries(
        Object.entries(headers).filter(([key]) => !STRUCTURAL_TAGS.has(key)),
      ),
      startFen,
      moves,
      result: isResult(headers['Result']) ? headers['Result'] : '*',
      ...(startComment && { startComment }),
    },
  };
}

export function exportPgn(game: Game): string {
  const chess = new Chess(game.startFen);
  for (const [key, value] of Object.entries(game.tags)) chess.setHeader(key, value);
  chess.setHeader('Result', game.result);

  if (game.startComment) chess.setComment(game.startComment);
  for (const move of game.moves) {
    chess.move(move.san);
    if (move.comment) chess.setComment(move.comment);
  }
  return chess.pgn({ maxWidth: 80 });
}

function isResult(value: string | undefined): value is GameResult {
  return value !== undefined && RESULTS.includes(value);
}

/** A new game starts at a tag line that follows move text. */
function splitGames(text: string): string[] {
  const games: string[][] = [];
  let current: string[] = [];
  let seenMoves = false;

  for (const line of text.split(/\r?\n/)) {
    const isTag = TAG_LINE.test(line);
    if (isTag && seenMoves) {
      games.push(current);
      current = [];
      seenMoves = false;
    } else if (!isTag && line.trim() !== '') {
      seenMoves = true;
    }
    current.push(line);
  }
  games.push(current);
  return games.map((lines) => lines.join('\n').trim()).filter((game) => game !== '');
}

function hasVariations(pgn: string): boolean {
  const moveText = pgn
    .split('\n')
    .filter((line) => !TAG_LINE.test(line))
    .join('\n')
    .replace(/\{[^}]*\}/g, '')
    .replace(/;.*$/gm, '');
  return moveText.includes('(');
}
