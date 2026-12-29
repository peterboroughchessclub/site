/**
 * Lets a chess engine have a say where handwriting and rules leave a choice open.
 *
 * People seldom give a game away in one move, so of two moves that fit the ink about equally
 * well, the sensible one was probably played. This is a light weight on the scales, never a
 * veto: real players do blunder, and clear handwriting always wins.
 */
import { applyMove, createGame, positionStatus } from '../chess/game';
import { isSure } from './doubts';
import { continueFrom, type Option, type ReconstructedMove, type Reconstruction } from './reconstruct';

/**
 * What it costs a move, as a negative log-probability, to throw away a won game at once.
 * On the real sheets, anything from 2 to 5 gave nearly the same result.
 */
const WASTE = 3;
/** Options less likely than this are not worth the engine's time. */
const POSSIBLE = 0.02;

interface Weighing<Game extends Reconstruction> {
  /** How many moves, from the first, are certain. */
  readonly known: number;
  /** White's expected share of the point in this position, from 0 to 1. */
  readonly whiteShare: (fen: string) => Promise<number>;
  /** Searches for the rest of the game after these moves. */
  readonly search: (known: readonly string[]) => Promise<Game>;
}

export async function weighMoves<Game extends Reconstruction>(
  found: Game,
  { known, whiteShare, search }: Weighing<Game>,
): Promise<Game> {
  let game = found;
  let fen = createGame().startFen;

  /** The share of the point for whoever plays this move. */
  const shareOf = async (san: string) => {
    const played = applyMove(fen, san);
    if (!played) return 0;
    const status = positionStatus(played.fenAfter);
    if (status.kind === 'checkmate') return 1;
    if (status.kind === 'draw') return 0.5;
    const white = await whiteShare(played.fenAfter);
    return played.color === 'w' ? white : 1 - white;
  };

  for (let ply = 0; ply < game.moves.length; ply++) {
    let move = game.moves[ply];
    if (!move) break;
    if (ply >= known && isOpen(move)) {
      const options = [{ san: move.san, probability: move.probability }, ...move.alternatives];
      const costs = new Map<string, number>();
      for (const { san, probability } of options) {
        if (probability >= POSSIBLE) costs.set(san, WASTE * (1 - (await shareOf(san))));
      }
      const [first, ...others] = weigh(options, costs);
      if (first && first.san !== move.san) {
        const again = await search([...game.moves.slice(0, ply).map(({ san }) => san), first.san]);
        const gain = (costs.get(move.san) ?? 0) - (costs.get(first.san) ?? 0);
        // The rest of the sheet must agree: it may only make sense after the other move.
        if (again.score + gain > game.score) {
          game = { ...again, moves: continueFrom(game.moves, ply, again.moves) };
          move = withOptions(game.moves[ply] ?? move, first, others);
        }
      } else if (first) move = withOptions(move, first, others);
      game = { ...game, moves: game.moves.with(ply, move) };
    }
    const played = applyMove(fen, move.san);
    if (!played) break;
    fen = played.fenAfter;
  }
  return game;
}

/**
 * Whether the choice is close. If an alternative is likelier, the rest of the game has
 * already overruled the cells nearby, and that says more than an engine can.
 */
function isOpen(move: ReconstructedMove): boolean {
  const rival = move.alternatives[0]?.probability ?? 0;
  return !isSure(move) && rival >= POSSIBLE && rival <= move.probability;
}

/** Shares out the same total probability again, likeliest first. */
function weigh(options: readonly Option[], costs: ReadonlyMap<string, number>): Option[] {
  const cheapest = Math.min(...costs.values());
  const weightOf = ({ san, probability }: Option) =>
    probability * Math.exp(cheapest - (costs.get(san) ?? cheapest + WASTE));
  const sum = (of: (option: Option) => number) => options.reduce((total, one) => total + of(one), 0);
  const scale = sum(({ probability }) => probability) / sum(weightOf);
  return options
    .map((option) => ({ san: option.san, probability: weightOf(option) * scale }))
    .sort((a, b) => b.probability - a.probability);
}

function withOptions(move: ReconstructedMove, first: Option, alternatives: readonly Option[]) {
  return { ...move, probability: first.probability, alternatives };
}
