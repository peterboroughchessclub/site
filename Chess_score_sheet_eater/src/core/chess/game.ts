/**
 * The game model: immutable data plus pure functions.
 *
 * chess.js is a mutable class, which is awkward for React (which detects change
 * by comparing references) and for the Stage 5 beam search (which needs many
 * candidate games sharing a prefix). So chess.js is used as a rules calculator
 * inside these functions and never escapes them.
 */
import { Chess, DEFAULT_POSITION, type Color, type PieceSymbol, type Square } from 'chess.js';

import { isDate, LONGEST_EVENT, type GameDetails } from './game-details';

export type { Color, Square };
export type PromotionPiece = Extract<PieceSymbol, 'q' | 'r' | 'b' | 'n'>;
export type GameResult = '1-0' | '0-1' | '1/2-1/2' | '*';

export interface PlayedMove {
  readonly san: string;
  readonly from: Square;
  readonly to: Square;
  readonly color: Color;
  readonly fenAfter: string;
  /** PGN comment following the move. */
  readonly comment?: string;
}

export interface Game {
  /** PGN tag pairs, excluding Result, SetUp and FEN, which have their own fields. */
  readonly tags: Readonly<Record<string, string>>;
  readonly startFen: string;
  /** PGN comment appearing before the first move. */
  readonly startComment?: string;
  readonly moves: readonly PlayedMove[];
  readonly result: GameResult;
}

export interface MoveInput {
  readonly from: Square;
  readonly to: Square;
  readonly promotion?: PromotionPiece;
}

interface LegalTarget {
  readonly to: Square;
  readonly isCapture: boolean;
  readonly isPromotion: boolean;
}

export type PositionStatus =
  | { readonly kind: 'playing'; readonly turn: Color; readonly inCheck: boolean }
  | { readonly kind: 'checkmate'; readonly winner: Color }
  | { readonly kind: 'draw'; readonly reason: 'stalemate' | 'insufficient material' };

export function createGame(tags: Record<string, string> = {}): Game {
  return { tags, startFen: DEFAULT_POSITION, moves: [], result: '*' };
}

/** Such as "Anna v Black". */
export function playersOf(game: Game): string {
  return `${tagOf(game, 'White') || 'White'} v ${tagOf(game, 'Black') || 'Black'}`;
}

/**
 * A "ply" is one move by one player. Ply 0 is the starting position and ply n is
 * the position after n moves have been made.
 */
export function fenAtPly(game: Game, ply: number): string {
  if (ply <= 0) return game.startFen;
  const move = game.moves[ply - 1];
  if (!move) throw new RangeError(`Ply ${ply} is outside a game of ${game.moves.length} plies`);
  return move.fenAfter;
}

/** A game from the standard starting position. Throws if a move is illegal. */
export function gameFromMoves(sans: readonly string[]): Game {
  let game = createGame();
  for (const san of sans) {
    const ply = game.moves.length;
    const move = applyMove(fenAtPly(game, ply), san);
    if (!move) throw new RangeError(`${san} is illegal at ply ${ply + 1}`);
    game = withMoveAt(game, ply, move);
  }
  return game;
}

/** Destinations for the piece on `square`, one entry per square. */
export function legalTargets(fen: string, square: Square): LegalTarget[] {
  const targets = new Map<Square, LegalTarget>();
  // A promotion yields four moves (Q, R, B, N) to one square; the map merges them.
  for (const move of new Chess(fen).moves({ square, verbose: true })) {
    targets.set(move.to, {
      to: move.to,
      isCapture: move.captured !== undefined,
      isPromotion: move.promotion !== undefined,
    });
  }
  return [...targets.values()];
}

/** Applies a move to a position, or returns null if it is illegal. */
export function applyMove(fen: string, input: MoveInput | string): PlayedMove | null {
  try {
    const { san, from, to, color, after } = new Chess(fen).move(input);
    return { san, from, to, color, fenAfter: after };
  } catch {
    // chess.js signals "illegal move" by throwing. Here it is an ordinary outcome.
    return null;
  }
}

/**
 * Plays `move` from the position at `ply`, discarding any moves after it.
 *
 * The result is recalculated, because "1-0" from an imported game says nothing
 * about a line that was changed afterwards.
 */
export function withMoveAt(game: Game, ply: number, move: PlayedMove): Game {
  return {
    ...game,
    moves: [...game.moves.slice(0, ply), move],
    result: resultOf(positionStatus(move.fenAfter)),
  };
}

export function positionStatus(fen: string): PositionStatus {
  const chess = new Chess(fen);
  const turn = chess.turn();
  if (chess.isCheckmate()) return { kind: 'checkmate', winner: turn === 'w' ? 'b' : 'w' };
  if (chess.isStalemate()) return { kind: 'draw', reason: 'stalemate' };
  if (chess.isInsufficientMaterial()) return { kind: 'draw', reason: 'insufficient material' };
  return { kind: 'playing', turn, inCheck: chess.inCheck() };
}

function resultOf(status: PositionStatus): GameResult {
  if (status.kind === 'checkmate') return status.winner === 'w' ? '1-0' : '0-1';
  return status.kind === 'draw' ? '1/2-1/2' : '*';
}

export interface MoveRow {
  readonly number: number;
  readonly white: NumberedMove | null;
  readonly black: NumberedMove | null;
}

export interface NumberedMove {
  /** The ply reached by playing this move. */
  readonly ply: number;
  readonly san: string;
}

/** Groups moves into scoresheet rows, allowing for games that start with Black to move. */
export function moveRows(game: Game): MoveRow[] {
  const firstNumber = Number(game.startFen.split(' ')[5] ?? 1);
  const offset = game.moves[0]?.color === 'b' ? 1 : 0;
  const rows: { number: number; white: NumberedMove | null; black: NumberedMove | null }[] = [];

  game.moves.forEach((move, index) => {
    const rowIndex = Math.floor((index + offset) / 2);
    const row = (rows[rowIndex] ??= { number: firstNumber + rowIndex, white: null, black: null });
    row[move.color === 'w' ? 'white' : 'black'] = { ply: index + 1, san: move.san };
  });
  return rows;
}

/** What a PGN tag says, or nothing where it has only "?", which stands for unknown. */
export function tagOf({ tags }: Game, tag: string): string {
  const value = tags[tag] ?? '';
  return value === '?' ? '' : value;
}

/** The date as a browser writes it, or nothing if any part of it is unknown. PGN has dots in it. */
export function dateOf({ tags }: Game): string {
  const date = (tags['Date'] ?? '').replaceAll('.', '-');
  return isDate(date) ? date : '';
}

/** Text from a PGN can be of any length, and hold characters that nobody sees. */
export function detailsOf(game: Game): GameDetails {
  const event = tagOf(game, 'Event').replace(/[\p{C}\p{Zl}\p{Zp}<>]+/gu, ' ').trim();
  return { date: dateOf(game), event: Array.from(event).slice(0, LONGEST_EVENT).join(''), result: game.result };
}
