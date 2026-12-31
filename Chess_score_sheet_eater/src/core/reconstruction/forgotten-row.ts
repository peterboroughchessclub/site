/**
 * Finds a row that a player forgot to write: a move by each side.
 *
 * The sign is a cell that clearly says something illegal. The search then takes it for a slip, or for another move that
 * looks a little like it. So this tries every pair of moves in each place shortly before it, and looks whether the cells
 * make sense again.
 *
 * The sheet can show that a row is missing, but often not where, and never what was played: many moves fit
 * equally well. An engine leaves out the blunders. What remains is a guess, so both moves are always left for
 * someone to check.
 */
import { applyMove, createGame, fenAtPly, gameFromMoves } from '../chess/game';
import { lookAgain, type Judging } from './look-again';
import {
  continueFrom,
  ROW_ALLOWANCE,
  type Clash,
  type ForgottenRows,
  type Option,
  type ReconstructedMove,
  type Reconstruction,
} from './reconstruct';
import { askAhead, shareAfter } from './share-after';

/** How many moves before the one that makes no sense the row may be missing: four rows. */
const FURTHEST = 8;
/** How much worse the next few cells may fit with a row, as a log-likelihood, for it to be tried on the whole game. */
const HARDLY = 2;
/**
 * How much better the whole game must fit before a row is added. Forgotten rows are rare, and with less than this
 * a cell or two that were misread explain it equally well.
 */
const ENOUGH = 4;
/** Rows that fit this much worse than the best are not worth the engine's time. */
const EQUAL = 1.5;
/** The cost of losing a won game in one move, as a negative log-probability. */
const BLUNDER = 6;
/** How many rows the engine looks at, with a few positions for each. */
const MOST_SHOWN = 60;
const MOST_OPTIONS = 4;
/** How many different rows are tried on the whole game. */
const MOST_TRIALS = 6;
/** Cells that have nothing to do with a row change the score of a whole game this much, so less says nothing. */
const CHANCE = 3;
/** With clashes weaker than this together, a forgotten row cannot be the better explanation. */
const WORTH_A_ROW = 6;
/** A clash as strong as this is hardly ever a misreading. */
const WORTH_SAYING = 6;
/** At how many suspect moves to look, for each row. The first time only at the clearest, because it takes seconds. */
const MOST_CLASHES = 3;
/** Someone who forgets more rows than this has to fill them in. */
const MOST_FORGOTTEN = 3;
/** From this strength, a cell that says something else, which is legal there, is believed for a trial. */
const WORTH_BELIEVING = 4;
/** Even the likeliest guess is only a guess. */
const MOST_SURE = 0.5;

interface Seeking<Game extends Reconstruction> extends Judging<Game> {
  /** See `GameSearch.clashes`. */
  readonly clashes: (game: Pick<Reconstruction, 'moves'>) => Promise<readonly Clash[]>;
  /** See `GameSearch.forgottenRows`. */
  readonly rows: (game: Pick<Reconstruction, 'moves'>, ply: number, trouble: number) => Promise<ForgottenRows>;
}

/** Whether neither this move nor the next one is on a sheet. */
export function isForgottenRow(moves: readonly ReconstructedMove[], ply: number): boolean {
  return [moves[ply], moves[ply + 1]].every((move) => move?.cells.every((cell) => cell === null));
}

/** Weighs odd moves again, and finds forgotten rows. */
export async function lookForRowsAgain<Game extends Reconstruction>(found: Game, seeking: Seeking<Game>): Promise<Game> {
  askAhead(found.moves, seeking.whiteShare);
  seeking = { ...seeking, rows: remembering(seeking.rows) };
  // Rows first: a second look may explain away the only move that shows that one is missing.
  const first = await findForgottenRows(found, seeking, 1);
  const whole = (await believingTheInk(first, seeking)) ?? first.game;
  if (whole.moves.some((_, ply) => isForgottenRow(whole.moves, ply))) return withSaid(whole, seeking);
  const seen = await lookAgain(found, seeking);
  return withSaid((await findForgottenRows(seen, seeking, MOST_CLASHES)).game, seeking);
}

/** A game, and how many forgotten rows were added to it. */
interface Mended<Game> {
  readonly game: Game;
  readonly rows: number;
}

/**
 * One wrong move can hide a forgotten row. If 3...e6 4. Nf3 is missing before Be7, taking a clear 1...f5 for e5 makes
 * Be7 legal. So the first cell that was not believed, although it says something legal, is believed for once. That is
 * only better if a row explains what is then impossible.
 */
async function believingTheInk<Game extends Reconstruction>(
  { game, rows }: Mended<Game>,
  seeking: Seeking<Game>,
): Promise<Game | null> {
  const before = (ply: number) => game.moves.slice(0, ply).map(({ san }) => san);
  const ignored = (await seeking.clashes(game)).find(
    ({ ply, says, strength }) =>
      ply >= seeking.known &&
      says !== null &&
      strength > WORTH_BELIEVING &&
      applyMove(fenAtPly(gameFromMoves(before(ply)), ply), says),
  );
  if (!ignored?.says || seeking.isLate?.()) return null;
  const beginning = [...before(ignored.ply), ignored.says];
  // What is odd right after it counts. Later cells may be odd only because of that.
  const believed = await seeking.search(beginning);
  const other = await findForgottenRows(believed, { ...seeking, known: beginning.length }, 1, 'first');
  const isBetter = other.rows > 0 && other.game.score + other.rows * ROW_ALLOWANCE > game.score + rows * ROW_ALLOWANCE + ENOUGH;
  return isBetter ? { ...other.game, moves: continueFrom(game.moves, ignored.ply, other.game.moves) } : null;
}

/** The second look for rows mostly asks about the same places as the first. */
function remembering(rows: Seeking<Reconstruction>['rows']): Seeking<Reconstruction>['rows'] {
  const known = new Map<string, ReturnType<typeof rows>>();
  return (game, ply, trouble) => {
    // What comes after the trouble does not matter, except where the next move on a sheet is.
    const next = game.moves.findIndex((move, at) => at >= trouble && move.cells.some((cell) => cell !== null));
    const moves = game.moves.slice(0, Math.max(trouble, next) + 1);
    const question = `${ply} ${trouble} ${moves.map(({ san, cells }) => `${san} ${cells.join()}`).join(' ')}`;
    const answer = known.get(question) ?? rows(game, ply, trouble);
    known.set(question, answer);
    return answer;
  };
}

async function findForgottenRows<Game extends Reconstruction>(
  found: Game,
  seeking: Seeking<Game>,
  most: number,
  order: 'strongest' | 'first' = 'strongest',
): Promise<Mended<Game>> {
  let game = found;
  /** The moves before this one are settled. */
  let from = seeking.known;
  let rows = 0;
  for (let count = 0; count < MOST_FORGOTTEN && !seeking.isLate?.(); count++) {
    const { moves } = game;
    const clashes = (await seeking.clashes(game)).filter(
      // Rows that were found already are no trouble.
      ({ ply }) => ply >= from && !isForgottenRow(moves, ply) && !isForgottenRow(moves, ply - 1),
    );
    const near = (ply: number) => clashes.filter((own) => Math.abs(own.ply - ply) <= FURTHEST);
    const suspects = clashes
      .filter((own) => order === 'strongest' || isStrong(own))
      .filter(({ ply }) => near(ply).reduce((sum, { strength }) => sum + strength, 0) > WORTH_A_ROW)
      .sort((a, b) => (order === 'first' ? a.ply - b.ply : b.strength - a.strength))
      .slice(0, most);
    let row: { game: Game; ply: number } | null = null;
    for (const { ply } of suspects) row ??= await findRow(game, from, ply, seeking);
    if (!row) break;
    from = row.ply + 2;
    rows += 1;
    // The moves after it were odd only because it was missing.
    game = await lookAgain(row.game, { ...seeking, known: from });
  }
  return { game, rows };
}

const isStrong = ({ says, strength }: Clash) => says !== null && strength > WORTH_SAYING;

/** Notes where a cell still says something impossible, because then only the player knows what is missing. */
async function withSaid<Game extends Reconstruction>(game: Game, { clashes, known }: Seeking<Game>): Promise<Game> {
  let { moves } = game;
  for (const { ply, says, strength } of await clashes(game)) {
    const move = moves[ply];
    if (move && says !== null && ply >= known && strength > WORTH_SAYING) moves = moves.with(ply, { ...move, says });
  }
  return { ...game, moves };
}

async function findRow<Game extends Reconstruction>(
  game: Game,
  known: number,
  trouble: number,
  { whiteShare, search, rows, isLate = () => false }: Seeking<Game>,
): Promise<{ game: Game; ply: number } | null> {
  const tried: { ply: number; moves: readonly [string, string]; value: number }[] = [];
  const last = Math.max(known, trouble - FURTHEST);
  const plies = Array.from({ length: Math.max(0, trouble - last + 1) }, (_, back) => trouble - back);
  // All at once, because several workers may share them.
  const places = await Promise.all(plies.map(async (ply) => ({ ply, ...(await rows(game, ply, trouble)) })));
  for (const { ply, without, rows: found } of places) {
    for (const { moves, score } of found) {
      // Places differ in how many cells come after them, so only what is gained can be compared.
      const value = score - without;
      if (value > -HARDLY) tried.push({ ply, moves, value });
    }
  }
  if (tried.length === 0) return null;
  const top = Math.max(...tried.map(({ value }) => value));
  const equal = tried.filter(({ value }) => value > top - EQUAL).sort((a, b) => b.value - a.value);

  const sansBefore = (ply: number) => game.moves.slice(0, ply).map(({ san }) => san);
  // Many rows make the next cells legal, and often only a much later one shows which knight had to be where. The same
  // moves in another place are the same row for that.
  const nameOf = ({ moves }: { readonly moves: readonly string[] }) => [...moves].sort().join(' ');
  const trials = new Map<string, number>();
  for (const row of equal) {
    if (trials.size >= MOST_TRIALS || (trials.size > 0 && isLate())) break;
    if (!trials.has(nameOf(row))) trials.set(nameOf(row), (await search([...sansBefore(row.ply), ...row.moves])).score);
  }
  const best = Math.max(...trials.values());
  // On most sheets no row is missing. This shows it before the engine has to look at anything.
  if (best + ROW_ALLOWANCE + EQUAL < game.score + ENOUGH) return null;
  const likely = equal
    .map((row) => ({ ...row, value: row.value + Math.min(0, (trials.get(nameOf(row)) ?? -Infinity) - best + CHANCE) }))
    .filter(({ value }) => value > top - 2 * EQUAL)
    .sort((a, b) => b.value - a.value);

  const fens = [createGame().startFen];
  for (const { san } of game.moves) {
    const played = applyMove(fens.at(-1) ?? '', san);
    if (!played) break;
    fens.push(played.fenAfter);
  }
  const judged: typeof tried = [];
  for (const row of likely.slice(0, MOST_SHOWN)) {
    if (isLate()) break;
    let fen = fens[row.ply] ?? '';
    // The moves on the sheet after it show whether the row makes sense where it is.
    const next = game.moves.slice(row.ply, trouble + 1).map(({ san }) => san);
    let before = 1 - (await shareAfter(fen, whiteShare));
    let lost = 0;
    for (const san of [...row.moves, ...next]) {
      const played = applyMove(fen, san);
      if (!played) break;
      fen = played.fenAfter;
      const share = await shareAfter(fen, whiteShare);
      lost += Math.max(0, before - share);
      before = 1 - share;
    }
    judged.push({ ...row, value: row.value - BLUNDER * lost });
  }
  const chosen = judged.reduce<(typeof judged)[number] | null>((a, b) => (a && a.value >= b.value ? a : b), null);
  if (!chosen) return null;

  const { ply } = chosen;
  const again = await search([...sansBefore(ply), ...chosen.moves]);
  if (again.score + ROW_ALLOWANCE < game.score + ENOUGH || !isForgottenRow(again.moves, ply)) return null;
  const here = judged.filter((row) => row.ply === ply);
  const [first, second] = chosen.moves;
  const moves = continueFrom(game.moves, ply, again.moves).map((move, index) => {
    if (index === ply) return guessed(move, first, share(here, ({ moves: [san] }) => san));
    const after = here.filter((row) => row.moves[0] === first);
    return index === ply + 1 ? guessed(move, second, share(after, ({ moves: [, san] }) => san)) : move;
  });
  return { game: { ...again, moves }, ply };
}

/** The probability of each move, by the best row that has it. Otherwise a move that fits any answer would win. */
function share<Row extends { readonly value: number }>(rows: readonly Row[], sanOf: (row: Row) => string): Option[] {
  const values = new Map<string, number>();
  for (const row of rows) values.set(sanOf(row), Math.max(values.get(sanOf(row)) ?? -Infinity, row.value));
  const top = Math.max(...values.values());
  const total = [...values.values()].reduce((sum, value) => sum + Math.exp(value - top), 0);
  return [...values]
    .map(([san, value]) => ({ san, probability: Math.exp(value - top) / total }))
    .sort((a, b) => b.probability - a.probability);
}

function guessed(move: ReconstructedMove, san: string, options: readonly Option[]): ReconstructedMove {
  const own = options.find((option) => option.san === san)?.probability ?? 0;
  return {
    ...move,
    probability: Math.min(MOST_SURE, own),
    alternatives: options.filter((option) => option.san !== san).slice(0, MOST_OPTIONS),
  };
}
