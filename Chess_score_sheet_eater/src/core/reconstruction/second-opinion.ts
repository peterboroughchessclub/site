/**
 * Asking another AI about moves. The user carries the question there and the answer back, so
 * this only writes the one and reads the other. An answer is a suggestion: it counts only if
 * it is a legal move, and only once the user accepts it.
 */
import { fenAtPly, type Game } from '../chess/game';
import { candidatesFor, type Notation } from '../recognition/notation';

export interface Asked {
  /** Counted from 0. */
  readonly ply: number;
  /** As it stands beside the handwriting, such as "12w". */
  readonly label: string;
}

export interface Opinion extends Asked {
  /** The move in the game now. */
  readonly current: string;
  /** What the answer says, as written there. */
  readonly said: string;
  /** The legal move that this means, or null if there is none. */
  readonly san: string | null;
}

export function writeQuestion(game: Game, asked: readonly Asked[], notation: Notation): string {
  const open = new Set(asked.map(({ ply }) => ply));
  const moves = game.moves
    .map(({ san }, ply) => `${ply % 2 === 0 ? `${ply / 2 + 1}. ` : ''}${san}${open.has(ply) ? '?' : ''}`)
    .join(' ');
  return [
    'The picture shows handwritten chess moves, cut out of a scoresheet. Beside each is its move number and w for White or b for Black.',
    ...(notation === 'descriptive'
      ? ['The sheet uses the older descriptive notation (N-KB3). Please answer in standard algebraic notation (Nf3).']
      : []),
    `This is the game as a program read it: ${moves}`,
    'A question mark means that the move before it may be wrong. Look at the handwriting first, then use the position to decide what was played.',
    `Answer with one line for each of these, and nothing else: ${asked.map(({ label }) => label).join(', ')}`,
    'Write each line like this: 12w: Nf3. If you cannot tell, write 12w: ?',
  ].join('\n\n');
}

/** Finds lines like "12w: Nf3", also inside lists, bold text or tables. */
export function readAnswer(text: string): ReadonlyMap<string, string> {
  const answers = new Map<string, string>();
  for (const [, number, side, said] of text.matchAll(
    /(\d{1,3})\s*\.?\s*([wb])\b[\s:.*|`=–—-]*([KQRBNOa-h0][\w+#=:-]*|\?)/g,
  )) {
    if (number && side && said) answers.set(`${Number(number)}${side}`, said);
  }
  return answers;
}

export function opinionsOn(game: Game, asked: readonly Asked[], answers: ReadonlyMap<string, string>): Opinion[] {
  return asked.flatMap(({ ply, label }) => {
    const said = answers.get(label);
    const current = game.moves[ply]?.san;
    if (said === undefined || current === undefined) return [];
    return [{ ply, label, current, said, san: meant(said, fenAtPly(game, ply)) }];
  });
}

const plain = (text: string) => text.replace(/0/g, 'O').replace(/[x:+#=]/g, '');

function meant(said: string, fen: string): string | null {
  const wanted = plain(said);
  const moves = candidatesFor(fen, 'algebraic');
  const exact = moves.find(({ san }) => plain(san) === wanted);
  if (exact) return exact.san;
  const loose = moves.filter(({ spellings }) => spellings.some((spelling) => plain(spelling) === wanted));
  return loose.length === 1 ? (loose[0]?.san ?? null) : null;
}
