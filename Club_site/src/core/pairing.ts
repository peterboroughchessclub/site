import { byName } from './ratings';
import { playedIn, standings } from './standings';
import type { Competition, League, Match, Player } from './types';

/**
 * Suggests the next round. Every two players have a weight, and the round with the largest sum is chosen from all
 * that are possible. The rules are those of the club's spreadsheets for divisions 1 and 2.
 */
export type PairingType = 'weighted-round-robin' | 'weighted-swiss';

/**
 * Weights by how often two players have met this season. `once` and `never` (swiss) go by how many players are
 * between them in the standings; the last number is for all that are further apart.
 */
export interface Weights {
  /** Round-robin: not met this season. By the meetings last season: none, one, more. */
  never: number[];
  once: number[];
  often: number;
}

export interface PairingTemplate {
  id: number;
  name: string;
  type: PairingType;
  weights: Weights;
}

export const USUAL_WEIGHTS: Record<PairingType, Weights> = {
  'weighted-round-robin': { never: [1002, 1000, 995], once: [400, 300, 0, -900, -8000], often: -10000 },
  'weighted-swiss': {
    never: [1100, 1000, 800, 500, 300, 0, -9000, -10000],
    once: [400, 300, 100, 0, -2000, -7000, -10000],
    often: -11000,
  },
};

/** The search doubles with every player. */
export const MOST_PLAYERS = 16;

export interface Board {
  white: Player;
  black: Player;
  weight: number;
  reason: string;
}

export interface Round {
  boards: Board[];
  bye: Player | null;
  total: number;
}

export function proposeRound(
  league: League,
  competition: Competition,
  attending: number[],
  { type, weights }: Pick<PairingTemplate, 'type' | 'weights'>,
): Round {
  if (attending.length > MOST_PLAYERS) throw new Error(`At most ${String(MOST_PLAYERS)} players can be paired`);
  const rankOf = new Map(standings(league, competition.id).map(({ player }, i) => [player.id, i + 1]));
  const here = new Set(attending);
  const players = league.players.filter(({ id }) => here.has(id)).sort(byName);
  for (const { id } of players) if (!rankOf.has(id)) rankOf.set(id, rankOf.size + 1);
  const rank = (player: Player) => rankOf.get(player.id) ?? 0;
  players.sort((a, b) => rank(a) - rank(b));

  const now = meetings(playedIn(league, competition.id));
  const before = meetings(playedIn(league, competition.previousSeason));
  const bye = players.length % 2 === 1 ? sitsOut(league, competition.id, players) : null;
  const paired = players.filter((player) => player !== bye);

  const pairs = paired.map((a) =>
    paired.map((b) => {
      const met = now.times(a, b);
      const metBefore = before.times(a, b);
      const gap = Math.abs(rank(a) - rank(b)) - 1;
      const isSwiss = type === 'weighted-swiss';
      const weight =
        met >= 2 ? weights.often : met === 1 ? pick(weights.once, gap) : pick(weights.never, isSwiss ? gap : metBefore);
      return { weight, reason: explain(met, metBefore, gap, isSwiss) };
    }),
  );
  const { total, chosen } = bestPairs(pairs.map((row) => row.map(({ weight }) => weight)));
  const boards = chosen.flatMap(([i, j]) => {
    const [a, b, pair] = [paired[i], paired[j], pairs[i]?.[j]];
    if (!a || !b || !pair) return [];
    const [white, black] = colours(a, b, now, before);
    return [{ white, black, ...pair }];
  });
  return { boards, bye, total };
}

/** The pairs with the largest sum, each player once. Every set of players that is left is worked out only once. */
export function bestPairs(weights: number[][]): { total: number; chosen: [number, number][] } {
  interface Best { total: number; chosen: [number, number][] }
  const known = new Map<number, Best>([[0, { total: 0, chosen: [] }]]);
  const solve = (left: number): Best => {
    const before = known.get(left);
    if (before) return before;
    const first = lowest(left);
    const others = left & ~(1 << first);
    let best: Best = { total: -Infinity, chosen: [] };
    for (let rest = others; rest; rest &= rest - 1) {
      const partner = lowest(rest);
      const after = solve(others & ~(1 << partner));
      const total = after.total + (weights[first]?.[partner] ?? 0);
      if (total > best.total) best = { total, chosen: [[first, partner], ...after.chosen] };
    }
    known.set(left, best);
    return best;
  };
  return solve((1 << weights.length) - 1);
}

function lowest(bits: number): number {
  return 31 - Math.clz32(bits & -bits);
}

function pick(weights: number[], index: number): number {
  return weights[Math.min(index, weights.length - 1)] ?? 0;
}

/** The lowest in the standings who was never left out before. A bye that was asked for does not count. */
function sitsOut(league: League, competition: number, players: Player[]): Player | null {
  const had = new Set(
    league.specials.filter((s) => s.competition === competition && s.kind === 'B').map(({ player }) => player),
  );
  return players.findLast(({ id }) => !had.has(id)) ?? players.at(-1) ?? null;
}

type Meetings = ReturnType<typeof meetings>;

function meetings(matches: Match[]) {
  const whites = new Map<string, number>();
  const balance = new Map<number, number>();
  const add = <K>(map: Map<K, number>, key: K, count: number) => map.set(key, (map.get(key) ?? 0) + count);
  for (const { white, black } of matches) {
    add(whites, `${String(white)}/${String(black)}`, 1);
    add(balance, white, 1);
    add(balance, black, -1);
  }
  const whiteAgainst = (a: Player, b: Player) => whites.get(`${String(a.id)}/${String(b.id)}`) ?? 0;
  return {
    whiteAgainst,
    times: (a: Player, b: Player) => whiteAgainst(a, b) + whiteAgainst(b, a),
    /** Games with White less games with Black. */
    balance: ({ id }: Player) => balance.get(id) ?? 0,
  };
}

/** `a` is the higher in the standings. The colours even out between the two, then over the season. */
function colours(a: Player, b: Player, now: Meetings, before: Meetings): [white: Player, black: Player] {
  const evenOut = ({ whiteAgainst }: Meetings) => whiteAgainst(a, b) - whiteAgainst(b, a);
  const isOdd = (season: Meetings) => season.times(a, b) % 2 === 1;
  const lean = isOdd(now) ? evenOut(now) : now.balance(a) - now.balance(b) || (isOdd(before) ? evenOut(before) : 0);
  return lean <= 0 ? [a, b] : [b, a];
}

function explain(met: number, metBefore: number, gap: number, isSwiss: boolean): string {
  if (met >= 2) return 'already met twice or more this season';
  const apart = gap === 0 ? 'adjacent in the standings' : `separated by ${String(gap)} in the standings`;
  if (met === 1) return `met once this season; ${apart}`;
  if (isSwiss) return `not yet met this season; ${apart}`;
  if (metBefore === 0) return 'never met this season or last';
  return `not yet met this season; met ${metBefore === 1 ? 'once' : 'twice or more'} last season`;
}
