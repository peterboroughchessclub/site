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
  /** Filled in by `positionKey`, which is asked for the same positions again and again. */
  key?: string;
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
  /** The castling rights that remain after it. */
  readonly castling: string;
  /** Worked out when first asked for. Most moves are never followed, and a board each is what costs most. */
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
export function positionKey(position: Position): string {
  if (position.key !== undefined) return position.key;
  const { board, turn, castling, enPassant } = position;
  // Two squares to a character keeps it short, since keys are compared often.
  for (let i = 0; i < 32; i++) {
    codes[i] = ((board[2 * i] ?? 0) + 6) * 13 + (board[2 * i + 1] ?? 0) + 6 + 32;
  }
  position.key = `${String.fromCharCode.apply(null, codes)}${turn}${castling}${enPassant}`;
  return position.key;
}
const codes = new Array<number>(32).fill(0);

export function legalMoves(position: Position): LegalMove[] {
  const drafts = draftMoves(position);
  return drafts.map((draft) => new FoundMove(position, draft, drafts));
}

interface Draft {
  readonly from: number;
  readonly to: number;
  readonly piece: number;
  readonly captured: number;
  readonly promotion: number;
  readonly enPassant: boolean;
  readonly castles: 'short' | 'long' | null;
  readonly check: boolean;
}

/** The legal moves, without the parts needed only to describe them. */
function draftMoves(position: Position, stopAtFirst = false): Draft[] {
  const { board, turn, castling } = position;
  const sign = turn === 'white' ? 1 : -1;
  const drafts: Draft[] = [];
  const king = board.indexOf(KING * sign);
  const enemyKing = board.indexOf(-KING * sign);
  const trial = board.slice();

  const add = (
    from: number,
    to: number,
    extra: Partial<Pick<Draft, 'promotion' | 'enPassant' | 'castles'>> = {},
  ) => {
    const { promotion = 0, enPassant = false, castles = null } = extra;
    const own = board[from] ?? 0;
    const target = board[to] ?? 0;
    const piece = own * sign;
    // The one rule that cannot be checked beforehand: your own king must be safe. The move is
    // tried on a spare board, because a new one for each move would cost more than the check.
    trial[from] = 0;
    trial[to] = promotion ? promotion * sign : own;
    if (enPassant) trial[to - 8 * sign] = 0;
    const [rookFrom, rookTo] = castles === 'short' ? [to + 1, to - 1] : [to - 2, to + 1];
    if (castles) {
      trial[rookFrom] = 0;
      trial[rookTo] = ROOK * sign;
    }
    const isSafe = !isAttacked(trial, piece === KING ? to : king, -sign);
    const check = isSafe && !stopAtFirst && isAttacked(trial, enemyKing, sign);
    if (castles) {
      trial[rookFrom] = ROOK * sign;
      trial[rookTo] = 0;
    }
    trial[from] = own;
    trial[to] = target;
    if (enPassant) trial[to - 8 * sign] = -PAWN * sign;
    if (!isSafe) return;
    const captured = enPassant ? PAWN : Math.abs(target);
    drafts.push({ from, to, piece, captured, promotion, enPassant, castles, check });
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
    for (const way of waysOf(piece, from)) {
      for (const to of way) {
        const target = (board[to] ?? 0) * sign;
        if (target <= 0) add(from, to);
        if (target !== 0 || !slides) break;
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

  // Recorded only if an enemy pawn stands ready to use it, so that positions which
  // differ in nothing that matters count as equal.
  let enPassant = -1;
  if (piece === PAWN && Math.abs(to - from) === 16) {
    const beside = [shift(to, [-1, 0]), shift(to, [1, 0])];
    if (beside.some((square) => next[square] === -PAWN * sign)) enPassant = (from + to) / 2;
  }
  return { board: next, turn: turn === 'white' ? 'black' : 'white', castling: rightsAfter(castling, from, to), enPassant };
}

/** Moving from or capturing on a corner, or moving the king, ends those rights. */
function rightsAfter(castling: string, from: number, to: number): string {
  let rights = castling;
  if (!rights) return rights;
  for (const [square, letters] of RIGHTS_LOST) {
    if (from === square || to === square) {
      for (const letter of letters) rights = rights.replace(letter, '');
    }
  }
  return rights;
}

const RIGHTS_LOST: readonly (readonly [square: number, letters: string])[] = [
  [0, 'Q'],
  [4, 'KQ'],
  [7, 'K'],
  [56, 'q'],
  [60, 'kq'],
  [63, 'k'],
];

class FoundMove implements LegalMove {
  readonly san: string;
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
  readonly castling: string;
  private readonly before: Position;
  private readonly draft: Draft;
  private after: Position | null = null;

  constructor(position: Position, draft: Draft, all: readonly Draft[]) {
    const { piece, castles, check } = draft;
    this.before = position;
    this.draft = draft;
    this.from = squareName(draft.from);
    this.to = squareName(draft.to);
    this.side = position.turn;
    this.piece = letter(piece);
    this.captured = draft.captured ? letter(draft.captured) : null;
    this.promotion = draft.promotion ? letter(draft.promotion) : null;
    this.enPassant = draft.enPassant;
    this.castles = castles;
    this.check = check;
    this.castling = rightsAfter(position.castling, draft.from, draft.to);
    this.mate = check && draftMoves(this.next, true).length === 0;

    let san: string;
    if (castles) san = castles === 'short' ? 'O-O' : 'O-O-O';
    else if (piece === PAWN) {
      san = `${this.captured ? `${this.from[0] ?? ''}x` : ''}${this.to}${this.promotion ? `=${this.promotion}` : ''}`;
    } else {
      san = `${this.piece}${originNeeded(draft, all)}${this.captured ? 'x' : ''}${this.to}`;
    }
    this.san = san + (this.mate ? '#' : check ? '+' : '');
  }

  get next(): Position {
    this.after ??= play(this.before, this.draft);
    return this.after;
  }
}

/** The file, rank or both, when another piece of the same kind could go there too. */
function originNeeded({ from, to, piece }: Draft, all: readonly Draft[]): string {
  let [hasRival, sameFile, sameRank] = [false, false, false];
  for (const other of all) {
    if (other.to !== to || other.piece !== piece || other.from === from) continue;
    hasRival = true;
    if (other.from % 8 === from % 8) sameFile = true;
    if (other.from >> 3 === from >> 3) sameRank = true;
  }
  if (!hasRival) return '';
  const [file = '', rank = ''] = squareName(from);
  return !sameFile ? file : !sameRank ? rank : file + rank;
}

function isAttacked(board: Int8Array, square: number, bySign: number): boolean {
  for (const [at] of JUMPS_FROM[square] ?? []) if (board[at as number] === KNIGHT * bySign) return true;
  const lines = LINES_FROM[square] ?? [];
  // The straight lines come first, then the diagonals.
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] as readonly number[];
    const slider = index < STRAIGHT.length ? ROOK : BISHOP;
    for (let distance = 0; distance < line.length; distance++) {
      const piece = (board[line[distance] as number] ?? 0) * bySign;
      if (piece === 0) continue;
      if (piece === slider || piece === QUEEN || (piece === KING && distance === 0)) return true;
      break;
    }
  }
  const [left, right] = [(square & 7) > 0, (square & 7) < 7];
  const row = square - 8 * bySign;
  return (left && board[row - 1] === PAWN * bySign) || (right && board[row + 1] === PAWN * bySign);
}

/** The squares that a piece can reach on an empty board, one list for each direction. */
function waysOf(piece: number, from: number): readonly (readonly number[])[] {
  if (piece === KNIGHT) return JUMPS_FROM[from] ?? [];
  const lines = LINES_FROM[from] ?? [];
  if (piece === BISHOP) return lines.slice(STRAIGHT.length);
  return piece === ROOK ? lines.slice(0, STRAIGHT.length) : lines;
}

/** The square that many files and ranks away, or -1 if it is off the board. */
function shift(square: number, [files, ranks]: Step): number {
  const file = (square & 7) + files;
  const rank = (square >> 3) + ranks;
  return square < 0 || file < 0 || file > 7 || rank < 0 || rank > 7 ? -1 : rank * 8 + file;
}

const FILES = 'abcdefgh';
const SQUARES = Array.from({ length: 64 }, (_, square) => `${FILES[square & 7] ?? ''}${(square >> 3) + 1}`);
const squareName = (square: number) => SQUARES[square] ?? '';
const squareIndex = (name: string) => FILES.indexOf(name[0] ?? '') + (Number(name[1]) - 1) * 8;
const letter = (piece: number) => LETTERS[piece - 1] as PieceLetter;

/** Worked out once, for each square: every line to the edge, nearest square first. */
const LINES_FROM = Array.from({ length: 64 }, (_, square) =>
  ALL_WAYS.map((step) => {
    const line: number[] = [];
    for (let at = shift(square, step); at >= 0; at = shift(at, step)) line.push(at);
    return line;
  }),
);
/** The same for a knight, whose lines are one square long. */
const JUMPS_FROM = Array.from({ length: 64 }, (_, square) =>
  JUMPS.map((step) => shift(square, step))
    .filter((to) => to >= 0)
    .map((to) => [to]),
);
