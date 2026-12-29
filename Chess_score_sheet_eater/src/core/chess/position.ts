/**
 * A fast legal-move generator for searching, where chess.js is too slow.
 *
 * The rest of the app uses chess.js. Reconstructing a game tries tens of thousands of
 * positions, and chess.js spends most of its time building details nobody reads. The
 * tests compare this with chess.js on thousands of positions, so the two cannot disagree
 * unnoticed.
 *
 * Positions are never changed: each move holds the new position that follows it.
 */
export type PieceLetter = 'P' | 'N' | 'B' | 'R' | 'Q' | 'K';
export type Side = 'white' | 'black';

export interface Position {
  /** 64 squares from a1, b1 to h8. Above 0 is White, below 0 Black, 0 is empty. */
  readonly board: Int8Array;
  readonly turn: Side;
  /** The castling rights that remain, as in FEN, such as "KQkq". */
  readonly castling: string;
  /** The square a pawn just passed over, or -1. */
  readonly enPassant: number;
}

export interface LegalMove {
  readonly san: string;
  /** Square names, such as "e4". */
  readonly from: string;
  readonly to: string;
  readonly side: Side;
  readonly piece: PieceLetter;
  readonly captured: PieceLetter | null;
  readonly promotion: PieceLetter | null;
  readonly enPassant: boolean;
  readonly castles: 'short' | 'long' | null;
  readonly check: boolean;
  readonly mate: boolean;
  readonly next: Position;
}

const LETTERS = 'PNBRQK';
const [PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING] = [1, 2, 3, 4, 5, 6] as const;

type Step = readonly [file: number, rank: number];
const STRAIGHT: readonly Step[] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const DIAGONAL: readonly Step[] = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const ALL_WAYS: readonly Step[] = [...STRAIGHT, ...DIAGONAL];
const JUMPS: readonly Step[] = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];

export function parseFen(fen: string): Position {
  const [placement = '', turn, castling = '-', enPassant = '-'] = fen.split(' ');
  const board = new Int8Array(64);
  placement.split('/').forEach((row, index) => {
    let file = 0;
    for (const char of row) {
      const skip = Number(char);
      if (skip) {
        file += skip;
        continue;
      }
      const piece = LETTERS.indexOf(char.toUpperCase()) + 1;
      board[(7 - index) * 8 + file] = char === char.toUpperCase() ? piece : -piece;
      file += 1;
    }
  });
  return {
    board,
    turn: turn === 'b' ? 'black' : 'white',
    castling: castling === '-' ? '' : castling,
    enPassant: enPassant === '-' ? -1 : squareIndex(enPassant),
  };
}

/** Equal for two positions exactly when the same moves can follow. */
export function positionKey({ board, turn, castling, enPassant }: Position): string {
  let key = '';
  // Two squares to a character keeps it short, since keys are compared often.
  for (let i = 0; i < 64; i += 2) {
    key += String.fromCharCode(((board[i] ?? 0) + 6) * 13 + (board[i + 1] ?? 0) + 6 + 32);
  }
  return `${key}${turn}${castling}${enPassant}`;
}

export function legalMoves(position: Position): LegalMove[] {
  const drafts = draftMoves(position);
  return drafts.map((draft) => finish(position, draft, drafts));
}

interface Draft {
  readonly from: number;
  readonly to: number;
  readonly piece: number;
  readonly captured: number;
  readonly promotion: number;
  readonly enPassant: boolean;
  readonly castles: 'short' | 'long' | null;
  readonly next: Position;
}

/** The legal moves, without the parts needed only to describe them. */
function draftMoves(position: Position, stopAtFirst = false): Draft[] {
  const { board, turn, castling } = position;
  const sign = turn === 'white' ? 1 : -1;
  const drafts: Draft[] = [];

  const add = (
    from: number,
    to: number,
    extra: Partial<Pick<Draft, 'promotion' | 'enPassant' | 'castles'>> = {},
  ) => {
    const { promotion = 0, enPassant = false, castles = null } = extra;
    const piece = (board[from] ?? 0) * sign;
    const captured = enPassant ? PAWN : Math.abs(board[to] ?? 0);
    const next = play(position, { from, to, piece, promotion, enPassant, castles });
    // The one rule that cannot be checked beforehand: your own king must be safe.
    const king = next.board.indexOf(KING * sign);
    if (isAttacked(next.board, king, -sign)) return;
    drafts.push({ from, to, piece, captured, promotion, enPassant, castles, next });
  };

  for (let from = 0; from < 64; from++) {
    if (stopAtFirst && drafts.length > 0) break;
    const piece = (board[from] ?? 0) * sign;
    if (piece <= 0) continue;
    if (piece === PAWN) {
      addPawnMoves(position, from, sign, add);
      continue;
    }
    const slides = piece === BISHOP || piece === ROOK || piece === QUEEN;
    for (const step of stepsOf(piece)) {
      let to = shift(from, step);
      while (to >= 0) {
        const target = (board[to] ?? 0) * sign;
        if (target <= 0) add(from, to);
        if (target !== 0 || !slides) break;
        to = shift(to, step);
      }
    }
  }

  const home = turn === 'white' ? 4 : 60;
  const rights = turn === 'white' ? ['K', 'Q'] : ['k', 'q'];
  const empty = (...squares: number[]) => squares.every((square) => board[square] === 0);
  const safe = (...squares: number[]) =>
    squares.every((square) => !isAttacked(board, square, -sign));
  if (castling.includes(rights[0] ?? '') && empty(home + 1, home + 2) && safe(home, home + 1)) {
    add(home, home + 2, { castles: 'short' });
  }
  if (
    castling.includes(rights[1] ?? '') &&
    empty(home - 1, home - 2, home - 3) &&
    safe(home, home - 1)
  ) {
    add(home, home - 2, { castles: 'long' });
  }
  return drafts;
}

function addPawnMoves(
  { board, enPassant }: Position,
  from: number,
  sign: number,
  add: (from: number, to: number, extra?: { promotion?: number; enPassant?: boolean }) => void,
): void {
  const advance = (to: number) => {
    const rank = to >> 3;
    if (rank !== 0 && rank !== 7) return add(from, to);
    for (const promotion of [QUEEN, ROOK, BISHOP, KNIGHT]) add(from, to, { promotion });
  };
  const one = shift(from, [0, sign]);
  if (board[one] === 0) {
    advance(one);
    const two = shift(one, [0, sign]);
    if (from >> 3 === (sign > 0 ? 1 : 6) && board[two] === 0) add(from, two);
  }
  for (const file of [-1, 1]) {
    const to = shift(from, [file, sign]);
    if (to < 0) continue;
    if ((board[to] ?? 0) * sign < 0) advance(to);
    else if (to === enPassant) add(from, to, { enPassant: true });
  }
}

function play(
  { board, turn, castling }: Position,
  move: Pick<Draft, 'from' | 'to' | 'piece' | 'promotion' | 'enPassant' | 'castles'>,
): Position {
  const { from, to, piece, promotion } = move;
  const sign = turn === 'white' ? 1 : -1;
  const next = board.slice();
  next[from] = 0;
  next[to] = (promotion || piece) * sign;
  if (move.enPassant) next[to - 8 * sign] = 0;
  if (move.castles) {
    const [rookFrom, rookTo] = move.castles === 'short' ? [to + 1, to - 1] : [to - 2, to + 1];
    next[rookTo] = next[rookFrom] ?? 0;
    next[rookFrom] = 0;
  }

  let rights = castling;
  if (rights) {
    // Moving from or capturing on a corner, or moving the king, ends those rights.
    for (const [square, letters] of RIGHTS_LOST) {
      if (from === square || to === square) {
        for (const letter of letters) rights = rights.replace(letter, '');
      }
    }
  }

  // Recorded only if an enemy pawn stands ready to use it, so that positions which
  // differ in nothing that matters count as equal.
  let enPassant = -1;
  if (piece === PAWN && Math.abs(to - from) === 16) {
    const beside = [shift(to, [-1, 0]), shift(to, [1, 0])];
    if (beside.some((square) => next[square] === -PAWN * sign)) enPassant = (from + to) / 2;
  }
  return { board: next, turn: turn === 'white' ? 'black' : 'white', castling: rights, enPassant };
}

const RIGHTS_LOST: readonly (readonly [square: number, letters: string])[] = [
  [0, 'Q'],
  [4, 'KQ'],
  [7, 'K'],
  [56, 'q'],
  [60, 'kq'],
  [63, 'k'],
];

function finish(position: Position, draft: Draft, all: readonly Draft[]): LegalMove {
  const { next, piece, castles } = draft;
  const enemy = next.turn === 'white' ? 1 : -1;
  const check = isAttacked(next.board, next.board.indexOf(KING * enemy), -enemy);
  const mate = check && draftMoves(next, true).length === 0;
  const from = squareName(draft.from);
  const to = squareName(draft.to);
  const promotion = draft.promotion ? letter(draft.promotion) : null;

  let san: string;
  if (castles) san = castles === 'short' ? 'O-O' : 'O-O-O';
  else if (piece === PAWN) {
    san = `${draft.captured ? `${from[0] ?? ''}x` : ''}${to}${promotion ? `=${promotion}` : ''}`;
  } else {
    san = `${letter(piece)}${originNeeded(draft, all)}${draft.captured ? 'x' : ''}${to}`;
  }

  return {
    san: san + (mate ? '#' : check ? '+' : ''),
    from,
    to,
    side: position.turn,
    piece: letter(piece),
    captured: draft.captured ? letter(draft.captured) : null,
    promotion,
    enPassant: draft.enPassant,
    castles,
    check,
    mate,
    next,
  };
}

/** The file, rank or both, when another piece of the same kind could go there too. */
function originNeeded({ from, to, piece }: Draft, all: readonly Draft[]): string {
  const rivals = all.filter((other) => other.to === to && other.piece === piece && other.from !== from);
  if (rivals.length === 0) return '';
  const [file = '', rank = ''] = squareName(from);
  if (rivals.every((other) => other.from % 8 !== from % 8)) return file;
  if (rivals.every((other) => other.from >> 3 !== from >> 3)) return rank;
  return file + rank;
}

function isAttacked(board: Int8Array, square: number, bySign: number): boolean {
  for (const step of JUMPS) if (board[shift(square, step)] === KNIGHT * bySign) return true;
  for (const file of [-1, 1]) {
    if (board[shift(square, [file, -bySign])] === PAWN * bySign) return true;
  }
  for (const step of ALL_WAYS) {
    const slider = step[0] === 0 || step[1] === 0 ? ROOK : BISHOP;
    let at = shift(square, step);
    if (board[at] === KING * bySign) return true;
    while (at >= 0 && board[at] === 0) at = shift(at, step);
    const piece = board[at];
    if (piece === slider * bySign || piece === QUEEN * bySign) return true;
  }
  return false;
}

function stepsOf(piece: number): readonly Step[] {
  if (piece === KNIGHT) return JUMPS;
  if (piece === BISHOP) return DIAGONAL;
  return piece === ROOK ? STRAIGHT : ALL_WAYS;
}

/** The square that many files and ranks away, or -1 if it is off the board. */
function shift(square: number, [files, ranks]: Step): number {
  const file = (square & 7) + files;
  const rank = (square >> 3) + ranks;
  return square < 0 || file < 0 || file > 7 || rank < 0 || rank > 7 ? -1 : rank * 8 + file;
}

const FILES = 'abcdefgh';
const squareName = (square: number) => `${FILES[square & 7] ?? ''}${(square >> 3) + 1}`;
const squareIndex = (name: string) => FILES.indexOf(name[0] ?? '') + (Number(name[1]) - 1) * 8;
const letter = (piece: number) => LETTERS[piece - 1] as PieceLetter;
