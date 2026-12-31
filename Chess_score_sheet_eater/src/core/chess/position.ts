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
  key?: number;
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
  /** One number for all of the above. */
  readonly code: number;
  /** Worked out when first asked for. Most moves are never followed, and a board each is what costs most. */
  readonly next: Position;
  /** Of `next`, without making it. See `positionKey`. */
  readonly nextKey: number;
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

/**
 * The same number for two positions if the same moves can follow, and otherwise another one. Two different positions
 * could in theory get the same number, but among the 100,000 of a long search that happens once in a million times.
 *
 * As chess engines do it ("Zobrist hashing"): each piece on each square has a random number of its own, and the key is all
 * of them combined with "exclusive or". A move changes a few, so the key after it needs no new board.
 */
export function positionKey(position: Position): number {
  if (position.key !== undefined) return position.key;
  const { board, turn, castling, enPassant } = position;
  let [low, high] = [0, 0];
  const mix = (index: number) => {
    low ^= RANDOM_LOW[index] as number;
    high ^= RANDOM_HIGH[index] as number;
  };
  for (let square = 0; square < 64; square++) if (board[square]) mix(placeOf(board[square] as number, square));
  if (turn === 'black') mix(BLACK_TO_MOVE);
  for (const right of castling) mix(RIGHTS_AT + RIGHTS.indexOf(right));
  if (enPassant >= 0) mix(PASSED_AT + enPassant);
  position.key = high * HIGH + low;
  return position.key;
}

/** Of 30 and 23 bits, which together fit exactly in one number. */
const [HIGH, HIGH_BITS] = [2 ** 30, 2 ** 23];
/** Where the numbers for other things than pieces begin. */
const BLACK_TO_MOVE = 13 * 64;
const RIGHTS_AT = BLACK_TO_MOVE + 1;
const RIGHTS = 'KQkq';
const PASSED_AT = RIGHTS_AT + RIGHTS.length;
const placeOf = (piece: number, square: number) => (piece + 6) * 64 + square;
/** Not `Math.random`, so that every run is the same. */
const random = randomNumbers(20_261_231);
const RANDOM_LOW = Int32Array.from({ length: PASSED_AT + 64 }, () => random() * HIGH);
const RANDOM_HIGH = Int32Array.from({ length: PASSED_AT + 64 }, () => random() * HIGH_BITS);

/** "Mulberry32", a well-known small generator of numbers from 0 to 1. */
function randomNumbers(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** The key of the position after a move, from the key before it. */
function keyAfter(position: Position, draft: Draft, castling: string): number {
  const { start: from, end: to, kind: piece, taken, becomes } = draft;
  const sign = position.turn === 'white' ? 1 : -1;
  const before = positionKey(position);
  let high = Math.floor(before / HIGH);
  let low = before - high * HIGH;
  const mix = (index: number) => {
    low ^= RANDOM_LOW[index] as number;
    high ^= RANDOM_HIGH[index] as number;
  };
  mix(BLACK_TO_MOVE);
  mix(placeOf(piece * sign, from));
  mix(placeOf((becomes || piece) * sign, to));
  if (draft.enPassant) mix(placeOf(-PAWN * sign, to - 8 * sign));
  else if (taken) mix(placeOf(-taken * sign, to));
  if (draft.castles) {
    const [rookFrom, rookTo] = rookSquares(draft.castles, to);
    mix(placeOf(ROOK * sign, rookFrom));
    mix(placeOf(ROOK * sign, rookTo));
  }
  if (castling !== position.castling) {
    for (const right of position.castling) if (!castling.includes(right)) mix(RIGHTS_AT + RIGHTS.indexOf(right));
  }
  if (position.enPassant >= 0) mix(PASSED_AT + position.enPassant);
  const passed = passedSquare(position.board, draft, sign);
  if (passed >= 0) mix(PASSED_AT + passed);
  return high * HIGH + low;
}

/** A move in numbers: squares from 0 to 63, and pieces from 1 to 6, or 0 for none. */
interface Draft {
  readonly start: number;
  readonly end: number;
  readonly kind: number;
  readonly taken: number;
  /** What a pawn is promoted to. */
  readonly becomes: number;
  readonly enPassant: boolean;
  readonly castles: 'short' | 'long' | null;
}

/** @param stopAtFirst if it only matters whether there is one. Such a move does not know whether it gives check. */
export function legalMoves(position: Position, stopAtFirst = false): LegalMove[] {
  const { board, turn, castling } = position;
  const sign = turn === 'white' ? 1 : -1;
  const found: FoundMove[] = [];
  const king = board.indexOf(KING * sign);
  const enemyKing = board.indexOf(-KING * sign);
  const trial = board.slice();
  // Few moves uncover a king or attack one, and only those have to be tried on the board.
  const inCheck = isAttacked(board, king, -sign);
  /** Own pieces between a king and a slider: the own king's shields, and those that give check when they step aside. */
  const shields = betweenSliders(board, king, sign, -sign);
  const curtains = stopAtFirst ? NO_SQUARES : betweenSliders(board, enemyKing, sign, sign);
  const checkedFrom = stopAtFirst ? null : squaresToCheckFrom(board, enemyKing, sign);

  const add: AddMove = (from, to, promotion = 0, enPassant = false, castles = null) => {
    const own = board[from] ?? 0;
    const target = board[to] ?? 0;
    const piece = own * sign;
    const mayUncover = inCheck || piece === KING || enPassant || shields.includes(from);
    const mayCheck =
      checkedFrom !== null &&
      (promotion > 0 || castles !== null || enPassant || ((checkedFrom[to] as number) & (1 << piece)) > 0 || curtains.includes(from));
    if (!mayUncover && !mayCheck) {
      found.push(new FoundMove(position, found, from, to, piece, Math.abs(target), promotion, enPassant, castles, false));
      return;
    }
    // The one rule that cannot be checked beforehand: your own king must be safe. The move is
    // tried on a spare board, because a new one for each move would cost more than the check.
    trial[from] = 0;
    trial[to] = promotion ? promotion * sign : own;
    if (enPassant) trial[to - 8 * sign] = 0;
    const [rookFrom, rookTo] = rookSquares(castles ?? 'short', to);
    if (castles) {
      trial[rookFrom] = 0;
      trial[rookTo] = ROOK * sign;
    }
    const isSafe = !mayUncover || !isAttacked(trial, piece === KING ? to : king, -sign);
    const check = isSafe && mayCheck && isAttacked(trial, enemyKing, sign);
    if (castles) {
      trial[rookFrom] = ROOK * sign;
      trial[rookTo] = 0;
    }
    trial[from] = own;
    trial[to] = target;
    if (enPassant) trial[to - 8 * sign] = -PAWN * sign;
    if (!isSafe) return;
    const captured = enPassant ? PAWN : Math.abs(target);
    found.push(new FoundMove(position, found, from, to, piece, captured, promotion, enPassant, castles, check));
  };

  for (let from = 0; from < 64; from++) {
    if (stopAtFirst && found.length > 0) break;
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
    add(home, home + 2, 0, false, 'short');
  }
  if (
    castling.includes(rights[1] ?? '') &&
    empty(home - 1, home - 2, home - 3) &&
    safe(home, home - 1)
  ) {
    add(home, home - 2, 0, false, 'long');
  }
  return found;
}

type AddMove = (from: number, to: number, promotion?: number, enPassant?: boolean, castles?: 'short' | 'long' | null) => void;

function addPawnMoves(
  { board, enPassant }: Position,
  from: number,
  sign: number,
  add: AddMove,
): void {
  const advance = (to: number) => {
    const rank = to >> 3;
    if (rank !== 0 && rank !== 7) return add(from, to);
    for (const promotion of [QUEEN, ROOK, BISHOP, KNIGHT]) add(from, to, promotion);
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
    else if (to === enPassant) add(from, to, 0, true);
  }
}

function play(
  { board, turn, castling }: Position,
  move: Draft,
): Position {
  const { start: from, end: to, kind: piece, becomes } = move;
  const sign = turn === 'white' ? 1 : -1;
  const next = board.slice();
  next[from] = 0;
  next[to] = (becomes || piece) * sign;
  if (move.enPassant) next[to - 8 * sign] = 0;
  if (move.castles) {
    const [rookFrom, rookTo] = rookSquares(move.castles, to);
    next[rookTo] = next[rookFrom] ?? 0;
    next[rookFrom] = 0;
  }

  const enPassant = passedSquare(board, move, sign);
  return { board: next, turn: turn === 'white' ? 'black' : 'white', castling: rightsAfter(castling, from, to), enPassant };
}

/** Where the rook starts and ends when its king castles to this square. */
const rookSquares = (castles: 'short' | 'long', to: number): readonly [number, number] =>
  castles === 'short' ? [to + 1, to - 1] : [to - 2, to + 1];

/**
 * The square that a pawn passes over in this move, or -1. Only if an enemy pawn stands ready to use it, so that positions
 * which differ in nothing that matters count as equal.
 */
function passedSquare(board: Int8Array, { start: from, end: to, kind: piece }: Draft, sign: number): number {
  if (piece !== PAWN || Math.abs(to - from) !== 16) return -1;
  const enemy = -PAWN * sign;
  const isReady = ((to & 7) > 0 && board[to - 1] === enemy) || ((to & 7) < 7 && board[to + 1] === enemy);
  return isReady ? (from + to) / 2 : -1;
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

/**
 * A search makes hundreds of thousands of these and looks at few, so each holds only numbers, and works out the
 * rest when asked.
 */
class FoundMove implements LegalMove, Draft {
  readonly before: Position;
  /** All moves from the same position. */
  readonly all: readonly FoundMove[];
  readonly start: number;
  readonly end: number;
  readonly kind: number;
  readonly taken: number;
  readonly becomes: number;
  readonly enPassant: boolean;
  readonly castles: 'short' | 'long' | null;
  readonly check: boolean;
  private after: Position | null = null;
  private keyAfter = -1;

  constructor(
    before: Position,
    all: readonly FoundMove[],
    start: number,
    end: number,
    kind: number,
    taken: number,
    becomes: number,
    enPassant: boolean,
    castles: 'short' | 'long' | null,
    check: boolean,
  ) {
    this.before = before;
    this.all = all;
    this.start = start;
    this.end = end;
    this.kind = kind;
    this.taken = taken;
    this.becomes = becomes;
    this.enPassant = enPassant;
    this.castles = castles;
    this.check = check;
  }

  get from(): string {
    return squareName(this.start);
  }
  get to(): string {
    return squareName(this.end);
  }
  get side(): Side {
    return this.before.turn;
  }
  get piece(): PieceLetter {
    return letter(this.kind);
  }
  get captured(): PieceLetter | null {
    return this.taken ? letter(this.taken) : null;
  }
  get promotion(): PieceLetter | null {
    return this.becomes ? letter(this.becomes) : null;
  }
  get castling(): string {
    return rightsAfter(this.before.castling, this.start, this.end);
  }
  get mate(): boolean {
    return this.check && legalMoves(this.next, true).length === 0;
  }

  get san(): string {
    const { castles, captured, promotion, from, to } = this;
    const sign = this.mate ? '#' : this.check ? '+' : '';
    if (castles) return (castles === 'short' ? 'O-O' : 'O-O-O') + sign;
    if (this.kind === PAWN) return `${captured ? `${from[0] ?? ''}x` : ''}${to}${promotion ? `=${promotion}` : ''}${sign}`;
    return `${this.piece}${originNeeded(this)}${captured ? 'x' : ''}${to}${sign}`;
  }

  get code(): number {
    let code = this.start * 64 + this.end;
    code = ((code * 7 + this.kind) * 7 + this.taken) * 7 + this.becomes;
    code = code * 3 + (this.check ? (this.mate ? 2 : 1) : 0);
    code = code * 3 + (this.castles === 'long' ? 2 : this.castles ? 1 : 0);
    return code * 4 + (this.enPassant ? 2 : 0) + (this.before.turn === 'white' ? 1 : 0);
  }

  get next(): Position {
    if (!this.after) {
      this.after = play(this.before, this);
      this.after.key = this.nextKey;
    }
    return this.after;
  }

  get nextKey(): number {
    if (this.keyAfter < 0) this.keyAfter = keyAfter(this.before, this, this.castling);
    return this.keyAfter;
  }
}

/** The file, rank or both, when another piece of the same kind could go there too. */
function originNeeded({ start: from, end: to, kind: piece, all }: FoundMove): string {
  let [hasRival, sameFile, sameRank] = [false, false, false];
  for (const other of all) {
    if (other.end !== to || other.kind !== piece || other.start === from) continue;
    hasRival = true;
    if (other.start % 8 === from % 8) sameFile = true;
    if (other.start >> 3 === from >> 3) sameRank = true;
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

const NO_SQUARES: readonly number[] = [];

/** The pieces of `sign` that stand alone between a king and a slider of `bySign`. */
function betweenSliders(board: Int8Array, king: number, sign: number, bySign: number): readonly number[] {
  let found: number[] | null = null;
  const lines = LINES_FROM[king] ?? [];
  for (let index = 0; index < lines.length; index++) {
    const slider = index < STRAIGHT.length ? ROOK : BISHOP;
    let between = -1;
    for (const square of lines[index] as readonly number[]) {
      const piece = board[square] as number;
      if (piece === 0) continue;
      if (between < 0) {
        if (piece * sign <= 0) break;
        between = square;
        continue;
      }
      if (piece === slider * bySign || piece === QUEEN * bySign) (found ??= []).push(between);
      break;
    }
  }
  return found ?? NO_SQUARES;
}

/** For each square the kinds of piece, one bit each, that attack a king from there. The same table is used every time. */
function squaresToCheckFrom(board: Int8Array, king: number, sign: number): Uint8Array {
  CHECKED_FROM.fill(0);
  const lines = LINES_FROM[king] ?? [];
  for (let index = 0; index < lines.length; index++) {
    const kinds = (1 << QUEEN) | (1 << (index < STRAIGHT.length ? ROOK : BISHOP));
    for (const square of lines[index] as readonly number[]) {
      CHECKED_FROM[square] = kinds;
      if (board[square] !== 0) break;
    }
  }
  for (const [square] of JUMPS_FROM[king] ?? []) CHECKED_FROM[square as number] = 1 << KNIGHT;
  for (const file of [-1, 1]) {
    const square = shift(king, [file, -sign]);
    if (square >= 0) CHECKED_FROM[square] = (CHECKED_FROM[square] as number) | (1 << PAWN);
  }
  return CHECKED_FROM;
}
const CHECKED_FROM = new Uint8Array(64);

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
