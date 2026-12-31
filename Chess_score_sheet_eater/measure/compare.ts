import type { Game } from '../src/core/chess/game';
import { parseFen, type Position } from '../src/core/chess/position';
import { doubtfulMoves } from '../src/core/reconstruction/doubts';
import { lookForRowsAgain } from '../src/core/reconstruction/forgotten-row';
import { GameSearch, type Reconstruction, type WrittenSheet } from '../src/core/reconstruction/reconstruct';
import { weighMoves } from '../src/core/reconstruction/weigh-moves';
import { PositionJudge } from '../src/services/position-judge';
import { prepareStockfish } from '../tests/support/stockfish';

export interface Review {
  readonly played: number;
  /** Moves in the right place before anyone corrected anything. */
  readonly rightAtOnce: number;
  /** How many moves had to be corrected, checking from the top, until all were right. */
  readonly corrections: number;
  /** How many of those were among the alternatives offered. */
  readonly offered: number;
  /** Moves reached with everything before them right, and given a probability over 90%. */
  readonly sure: number;
  readonly sureAndRight: number;
  /** Moves that were right, but marked as uncertain all the same. */
  readonly needlesslyAsked: number;
  readonly wrong: readonly Wrong[];
}

/** A move that had to be corrected, although everything before it was right. */
export interface Wrong {
  /** Counted from 0. */
  readonly ply: number;
  readonly was: string | null;
  readonly now: string;
  /** How sure the app was. */
  readonly probability: number;
  readonly offered: boolean;
}

/**
 * Plays the part of a careful user, who corrects the first wrong move, lets the search
 * try the rest again, and repeats until the game is right.
 */
export async function review(game: Game, sheets: readonly WrittenSheet[]): Promise<Review> {
  const engine = prepareStockfish();
  const judge = new PositionJudge(engine.connect);
  try {
    return await reviewWith(judge, game, sheets);
  } finally {
    judge.close();
    engine.remove();
  }
}

/** What the app shows: the best game, after the engine has weighed the open choices. */
export async function findBest(
  judge: PositionJudge,
  start: Position,
  sheets: readonly WrittenSheet[],
  known: readonly string[],
): Promise<Reconstruction> {
  const game = new GameSearch(start, sheets);
  const judging = {
    known: known.length,
    whiteShare: judge.whiteShare,
    search: (sans: readonly string[]) => Promise.resolve(game.reconstruct({ known: sans })),
    score: (beginnings: readonly (readonly string[])[]) => Promise.resolve(game.scoreBeginnings(beginnings)),
    clashes: (found: Pick<Reconstruction, 'moves'>) => Promise.resolve(game.clashes(found)),
    rows: (...asked: Parameters<GameSearch['forgottenRows']>) => Promise.resolve(game.forgottenRows(...asked)),
  };
  return weighMoves(await lookForRowsAgain(game.reconstruct({ known }), judging), judging);
}

async function reviewWith(judge: PositionJudge, game: Game, sheets: readonly WrittenSheet[]): Promise<Review> {
  const truth = game.moves.map(({ san }) => san);
  const start = parseFen(game.startFen);
  const count = { rightAtOnce: 0, corrections: 0, offered: 0, sure: 0, sureAndRight: 0, needlesslyAsked: 0 };
  const wrong: Wrong[] = [];
  let checked = 0;

  for (let round = 0; checked < truth.length; round++) {
    const { moves } = await findBest(judge, start, sheets, truth.slice(0, checked));
    const doubtful = new Set(doubtfulMoves(moves, checked));
    if (round === 0) count.rightAtOnce = truth.filter((san, ply) => moves[ply]?.san === san).length;
    for (; checked < truth.length; checked++) {
      const move = moves[checked];
      const san = truth[checked];
      const right = move?.san === san;
      if (move && move.probability > 0.9) {
        count.sure += 1;
        if (right) count.sureAndRight += 1;
      }
      if (right && doubtful.has(checked)) count.needlesslyAsked += 1;
      if (right) continue;
      count.corrections += 1;
      const offered = move?.alternatives.some((option) => option.san === san) ?? false;
      if (offered) count.offered += 1;
      wrong.push({ ply: checked, was: move?.san ?? null, now: san ?? '', probability: move?.probability ?? 0, offered });
      checked += 1;
      break;
    }
  }
  return { played: truth.length, ...count, wrong };
}

export function reviewRow(reviews: readonly Review[]) {
  const sum = (key: Exclude<keyof Review, 'wrong'>) => reviews.reduce((total, one) => total + one[key], 0);
  const percent = (part: number, whole: number) =>
    whole === 0 ? '-' : `${Math.round((100 * part) / whole)}%`;
  return {
    moves: sum('played'),
    'right at once': percent(sum('rightAtOnce'), sum('played')),
    corrections: sum('corrections'),
    'of those offered': sum('offered'),
    'over 90% sure': percent(sum('sure'), sum('played')),
    'asked needlessly': sum('needlesslyAsked'),
    'and right': percent(sum('sureAndRight'), sum('sure')),
  };
}
