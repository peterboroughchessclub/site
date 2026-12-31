/**
 * All the ways a person might write each legal move.
 *
 * Scoresheets rarely use official notation. For cxd5 people write `cd`, `cd5` or `c:d5`,
 * and older players may write PxP. The recogniser therefore compares handwriting with
 * every one of these spellings, not only the official one.
 *
 * Capital and small letters, and O and 0, are not listed separately: comparing text
 * already treats them as nearly the same (see `text-score.ts`).
 */
import { legalMoves, parseFen, type LegalMove } from '../chess/position';

/**
 * `algebraic` names squares by file letter and rank (Nf3). `descriptive` names them by the
 * piece that starts on the file, counted from the player's own side (N-KB3).
 */
export type Notation = 'algebraic' | 'descriptive';
export const NOTATIONS: readonly Notation[] = ['algebraic', 'descriptive'];

export interface Candidate {
  readonly san: string;
  readonly spellings: readonly string[];
  /** Spellings that few people use here, so another move with a usual one goes first. */
  readonly unusual: readonly string[];
}

/** Every legal move in a position, with its spellings in one notation. */
export function candidatesFor(fen: string, notation: Notation): Candidate[] {
  return legalMoves(parseFen(fen)).map((move) => candidateFor(move, notation));
}

export function candidateFor(move: LegalMove, notation: Notation): Candidate {
  let bodies: string[];
  if (move.castles) bodies = [move.castles === 'short' ? 'O-O' : 'O-O-O'];
  else bodies = notation === 'algebraic' ? algebraic(move) : descriptive(move);
  const marks = checkMarks(move);
  const marked = (texts: readonly string[]) => texts.flatMap((text) => marks.map((mark) => text + mark));
  return {
    san: move.san,
    spellings: marked(bodies),
    unusual: notation === 'algebraic' ? marked(namingWhatIsTaken(move)) : [],
  };
}

/** Many people leave out the check sign, or write it their own way. */
function checkMarks({ check, mate }: LegalMove): string[] {
  if (mate) return ['', '#', '++', '+', 'mate'];
  return check ? ['', '+', 'ch', '++'] : [''];
}

function algebraic(move: LegalMove): string[] {
  const [fromFile = '', fromRank = ''] = move.from;
  const [toFile = ''] = move.to;
  const captures = move.captured ? ['x', '', ':'] : [''];

  if (move.piece === 'P') {
    if (!move.captured) return promotions(move, [move.to]);
    const targets = captures.map((sign) => `${fromFile}${sign}${move.to}`);
    const short = captures.map((sign) => `${fromFile}${sign}${toFile}`);
    // Some people leave out the file the pawn came from: xc6.
    // Or only name the square, or add that file at the end: c6(b).
    const all = promotions(move, [...targets, ...short, `x${move.to}`, move.to, `${move.to}(${fromFile})`]);
    return move.enPassant ? all.flatMap((text) => [text, `${text}ep`, `${text}e.p.`]) : all;
  }

  // The origin is official only when needed, but people add it freely, or forget it.
  const { piece } = move;
  return [
    ...['', fromFile, fromRank].flatMap((origin) => captures.map((sign) => `${piece}${origin}${sign}${move.to}`)),
    `${piece}${move.to}(${fromFile})`,
    `${piece}${move.to}(${fromRank})`,
  ];
}

/** Some people name the piece they take, not its square, though all else is algebraic: BxB, NxP, exP. */
function namingWhatIsTaken(move: LegalMove): string[] {
  const { piece, captured, from } = move;
  if (!captured) return [];
  const movers = piece === 'P' ? ['P', from.charAt(0)] : [piece];
  const texts = promotions(move, movers.map((mover) => `${mover}x${captured}`));
  return move.enPassant ? texts.flatMap((text) => [text, `${text}ep`]) : texts;
}

/** What stands on each file at the start, without and with its side of the board. */
const FILE_NAMES: Readonly<Record<string, readonly string[]>> = {
  a: ['R', 'QR'],
  b: ['N', 'QN'],
  c: ['B', 'QB'],
  d: ['Q'],
  e: ['K'],
  f: ['B', 'KB'],
  g: ['N', 'KN'],
  h: ['R', 'KR'],
};

function descriptive(move: LegalMove): string[] {
  const names = (file = '') => FILE_NAMES[file] ?? [];
  const [fromFile = '', fromRank = ''] = move.from;
  const [toFile, toRank = ''] = move.to;
  const ownRank = (rank: string) => (move.side === 'white' ? Number(rank) : 9 - Number(rank));

  const { piece } = move;
  let movers: string[] = [piece];
  if (piece === 'P') {
    movers.push(...names(fromFile).map((name) => `${name}P`));
  } else if (piece !== 'K' && piece !== 'Q') {
    // Strictly, a "king's knight" is the one that started on that side. After a few
    // moves people mean the one that stands there now, which is what this assumes.
    movers.push(`${'abcd'.includes(fromFile) ? 'Q' : 'K'}${piece}`);
    movers.push(`${piece}(${names(fromFile)[0] ?? ''}${ownRank(fromRank)})`);
  }

  let targets: string[];
  if (move.captured) {
    const taken = move.captured;
    const pawns = taken === 'P' ? names(toFile).map((name) => `${name}P`) : [];
    targets = [taken, ...pawns].map((target) => `x${target}`);
    if (move.enPassant) targets = targets.flatMap((target) => [target, `${target}ep`]);
  } else {
    targets = names(toFile).map((name) => `-${name}${ownRank(toRank)}`);
  }

  // "Kt" is the older abbreviation for a knight.
  if (piece === 'N') movers = movers.flatMap((mover) => [mover, mover.replace('N', 'Kt')]);
  return promotions(
    move,
    movers.flatMap((mover) => targets.map((target) => mover + target)),
  );
}

function promotions({ promotion }: LegalMove, texts: string[]): string[] {
  if (!promotion) return texts;
  return texts.flatMap((text) => [
    `${text}=${promotion}`,
    `${text}${promotion}`,
    `${text}(${promotion})`,
  ]);
}
