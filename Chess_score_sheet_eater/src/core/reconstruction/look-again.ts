/**
 * Goes back to moves that seem odd, and seriously tries what else the writing could say.
 *
 * The search for the game keeps only the best games so far, so the right one can be dropped
 * early, and then nothing in the result shows it. But a wrong move often gives something
 * away on the board: a piece is lost for nothing. So an engine points at the moves that
 * deserve a second look. The sheet then has to decide: another move is taken only if the cells
 * after it fit better. Blunders count against a move as well, also those that come after it: a piece
 * given away for nothing often means that an earlier move was read wrongly.
 */
import { applyMove, createGame, positionStatus } from '../chess/game';
import { isSure } from './doubts';
import { continueFrom, type Beginning, type ReconstructedMove, type Reconstruction } from './reconstruct';

/** Losing this much of the expected point at once is odd. A lost pawn is less, a lost piece more. */
const ODD_LOSS = 0.12;
/** The cost of losing a won game in one move, as a negative log-probability. */
const BLUNDER = 6;
/** Smaller losses are the noise of a quick look. */
const NOISE = 0.05;
/** How many moves after one are searched for blunders. */
const NEXT_MOVES = 16;
/** How many other moves to try at each place. */
const MOST_RIVALS = 4;
/** The same where something is given away: the right move may look quite different to the reader. */
const MOST_RIVALS_OF_BLUNDER = 8;
/** With a rival closer than this, as a log-likelihood, a move is not certain. */
const CLOSE = 3;

export interface Judging<Game extends Reconstruction> {
  /** How many moves, from the first, are certain. */
  readonly known: number;
  /** White's expected share of the point in this position, from 0 to 1. */
  readonly whiteShare: (fen: string) => Promise<number>;
  /** Searches for the rest of the game after these moves. */
  readonly search: (known: readonly string[]) => Promise<Game>;
  /** See `scoreBeginnings`. */
  readonly score: (beginnings: readonly (readonly string[])[]) => Promise<readonly Beginning[]>;
  /** After each move, with the number of moves looked at and of all. */
  readonly onProgress?: (done: number, total: number) => void;
  /** Whether it has taken long enough. The moves not looked at stay as they are. */
  readonly isLate?: () => boolean;
}

export async function lookAgain<Game extends Reconstruction>(
  found: Game,
  { known, whiteShare, search, score, onProgress, isLate = () => false }: Judging<Game>,
): Promise<Game> {
  let game = found;
  let fen = createGame().startFen;
  /** Of the point, for whoever is to move. */
  let before = 0.5;

  /** The position after a move, and the share of the point that it leaves to whoever plays it. */
  const play = async (from: string, san: string) => {
    const played = applyMove(from, san);
    if (!played) return null;
    const { fenAfter, color } = played;
    const status = positionStatus(fenAfter);
    if (status.kind === 'checkmate') return { fenAfter, share: 1 };
    if (status.kind === 'draw') return { fenAfter, share: 0.5 };
    const white = await whiteShare(fenAfter);
    return { fenAfter, share: color === 'w' ? white : 1 - white };
  };

  /** What the blunders in the next moves of a game cost it. */
  const costOf = async (next: readonly string[]) => {
    let at = { fen, before };
    let lost = 0;
    for (const san of next.slice(0, NEXT_MOVES)) {
      const played = await play(at.fen, san);
      if (!played) break;
      lost += Math.max(0, at.before - played.share - NOISE);
      at = { fen: played.fenAfter, before: 1 - played.share };
    }
    return BLUNDER * lost;
  };
  const sansOf = ({ moves }: Reconstruction, from: number) => moves.slice(from).map(({ san }) => san);

  for (let ply = 0; ply < game.moves.length && !isLate(); ply++) {
    onProgress?.(ply, game.moves.length);
    let move = game.moves[ply] as ReconstructedMove;
    let played = await play(fen, move.san);
    if (!played) break;
    const isBlunder = before - played.share >= ODD_LOSS;
    const isOdd = !isSure(move) || !move.matchesInk || isBlunder;
    const rivals = rivalsOf(move, isBlunder ? MOST_RIVALS_OF_BLUNDER : MOST_RIVALS);
    if (ply >= known && isOdd && rivals.length > 0) {
      const start = game.moves.slice(0, ply).map(({ san }) => san);
      const sans = [move.san, ...rivals];
      const tried = await score(sans.map((san) => [...start, san]));
      const valueOf = async ({ score: fit, moves }: Beginning) => fit - (await costOf(moves.slice(ply)));
      const own = tried[0] ? await valueOf(tried[0]) : 0;
      const values: { san: string; value: number }[] = [];
      let highest = own;
      for (const [index, san] of rivals.entries()) {
        const beginning = tried[index + 1];
        // Blunders can only make it worse, so one that is already behind need not be shown to the engine.
        const isBehind = !beginning || beginning.score < highest - CLOSE;
        const value = isBehind ? (beginning?.score ?? -Infinity) - CLOSE : await valueOf(beginning);
        values.push({ san, value });
        highest = Math.max(highest, value);
      }
      const best = values.reduce((one, other) => (other.value > one.value ? other : one));
      if (best.value > own) {
        const again = await search([...start, best.san]);
        const gain = (await costOf(sansOf(game, ply))) - (await costOf(sansOf(again, ply)));
        if (again.score + gain > game.score) {
          game = { ...again, moves: continueFrom(game.moves, ply, again.moves) };
          move = questioned({ ...(game.moves[ply] as ReconstructedMove) }, best.value, [
            ...values.filter(({ san }) => san !== best.san),
            { san: move.san, value: own },
          ]);
          game = { ...game, moves: game.moves.with(ply, move) };
          played = (await play(fen, move.san)) ?? played;
        }
      } else if (own - best.value < CLOSE && isSure(move)) {
        move = questioned(move, own, values);
        game = { ...game, moves: game.moves.with(ply, move) };
      }
    }
    fen = played.fenAfter;
    before = 1 - played.share;
  }
  return game;
}

function rivalsOf({ san, alternatives, lookalikes = [] }: ReconstructedMove, most: number): string[] {
  const all = new Set([...alternatives.slice(0, 2).map((option) => option.san), ...lookalikes, ...alternatives.map((option) => option.san)]);
  all.delete(san);
  return [...all].slice(0, most);
}

/** Shares out the probability between a move and its rivals by how well each does. */
function questioned(move: ReconstructedMove, own: number, rivals: readonly { san: string; value: number }[]) {
  const top = Math.max(own, ...rivals.map(({ value }) => value));
  const weight = (value: number) => Math.exp(value - top);
  const total = rivals.reduce((sum, { value }) => sum + weight(value), weight(own));
  return {
    ...move,
    probability: weight(own) / total,
    alternatives: rivals
      .map(({ san, value }) => ({ san, probability: weight(value) / total }))
      .sort((a, b) => b.probability - a.probability),
  };
}
