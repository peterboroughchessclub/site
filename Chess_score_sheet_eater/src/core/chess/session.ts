/**
 * What the user is doing with a game: which move they are looking at, which way
 * round the board is, and what their last change replaced.
 *
 * This is a reducer, but it is still plain TypeScript. React's useReducer drives it
 * in the app, and tests call it directly.
 */
import { withMoveAt, createGame, type Game, type GameResult, type PlayedMove } from './game';

export type PlayerColor = 'White' | 'Black';

export interface Session {
  /** Under which the game is saved. */
  readonly id: string;
  /** Whether it is worth saving. A sample game is not, until someone changes it. */
  readonly keep: boolean;
  readonly game: Game;
  readonly ply: number;
  readonly orientation: 'white' | 'black';
  /** Moves read from a photo that still need a check, counted from 0. */
  readonly doubts: readonly number[];
  /** Names read from a photo that nobody has confirmed or changed yet. */
  readonly guesses: readonly PlayerColor[];
  /** The game before a new move cut off later ones, so that this can be undone. */
  readonly replaced: Replaced | null;
  /** Whether a new move cut off later ones, and nothing has taken their place yet. */
  readonly isCut: boolean;
}

export interface Replaced {
  readonly doubts: readonly number[];
  readonly game: Game;
  readonly ply: number;
}

export type SessionAction =
  | { type: 'gameOpened'; id: string; keep: boolean; game: Game; ply?: number; doubts?: readonly number[]; isCut?: boolean; guesses?: readonly PlayerColor[] }
  /** The photo of this game was read, for the first time or again. */
  | { type: 'scanRead'; id: string; game: Game; doubts: readonly number[] }
  /** Moves were confirmed as they are. A change before that is not to be undone any more. */
  | { type: 'scanChecked'; doubts: readonly number[] }
  /** Null for a name that could not be read. */
  | { type: 'namesRead'; id: string; names: Readonly<Record<PlayerColor, string | null>> }
  | { type: 'nameConfirmed'; color: PlayerColor }
  | { type: 'movePlayed'; move: PlayedMove }
  /** The rest of the game after a changed move, read again from the photo. */
  | { type: 'restRead'; game: Game; doubts: readonly number[] }
  | { type: 'wentToPly'; ply: number }
  | { type: 'steppedBy'; delta: number }
  | { type: 'replacementUndone' }
  | { type: 'boardFlipped' }
  | { type: 'tagChanged'; tag: string; value: string }
  | { type: 'resultChanged'; result: GameResult };

export function newSession(id: string): Session {
  return {
    id,
    keep: false,
    game: createGame(),
    ply: 0,
    orientation: 'white',
    doubts: [],
    guesses: [],
    replaced: null,
    isCut: false,
  };
}

export function sessionReducer(state: Session, action: SessionAction): Session {
  const { game, ply } = state;
  const goTo = (target: number): Session => ({
    ...state,
    ply: Math.min(Math.max(target, 0), game.moves.length),
  });

  switch (action.type) {
    case 'gameOpened':
      return {
        ...newSession(action.id),
        keep: action.keep,
        game: action.game,
        ply: action.ply ?? 0,
        doubts: action.doubts ?? [],
        isCut: action.isCut ?? false,
        guesses: action.guesses ?? [],
      };

    case 'scanRead': {
      // Another game may have been opened while this one was being read.
      if (action.id !== state.id) return state;
      const { moves, startFen, result } = action.game;
      return {
        ...newSession(state.id),
        keep: true,
        orientation: state.orientation,
        guesses: state.guesses,
        // Names and a result may have been filled in already.
        game: { ...game, startFen, moves, result: result === '*' ? game.result : result },
        doubts: action.doubts,
      };
    }

    case 'scanChecked':
      return { ...state, doubts: action.doubts, replaced: null };

    case 'namesRead': {
      if (action.id !== state.id) return state;
      const colors = (['White', 'Black'] as const).filter((color) => {
        const own = game.tags[color];
        // What someone typed is better than what a computer reads.
        return action.names[color] && (!own || own === '?' || state.guesses.includes(color));
      });
      return {
        ...state,
        keep: true,
        game: {
          ...game,
          tags: { ...game.tags, ...Object.fromEntries(colors.map((color) => [color, action.names[color] ?? '?'])) },
        },
        guesses: [...new Set([...state.guesses, ...colors])],
      };
    }

    case 'nameConfirmed':
      return { ...state, guesses: state.guesses.filter((color) => color !== action.color) };

    case 'movePlayed': {
      const next = game.moves[ply];
      // Playing the move already recorded here just steps through the game.
      if (next?.san === action.move.san) return goTo(ply + 1);
      return {
        ...state,
        keep: true,
        game: withMoveAt(game, ply, action.move),
        ply: ply + 1,
        // Whoever plays a different move here has decided about this one too.
        doubts: state.doubts.filter((move) => move < ply),
        replaced: next ? { game, ply, doubts: state.doubts } : null,
        isCut: state.isCut || next !== undefined,
      };
    }

    case 'restRead': {
      const { moves, result } = action.game;
      const before = state.replaced?.game.result ?? game.result;
      return {
        ...state,
        // The user stays where they are, and can still undo the change.
        game: { ...game, moves, result: result === '*' ? before : result },
        doubts: action.doubts,
        isCut: false,
      };
    }

    case 'wentToPly':
      return goTo(action.ply);

    case 'steppedBy':
      return goTo(ply + action.delta);

    case 'replacementUndone':
      if (!state.replaced) return state;
      return {
        ...state,
        ...state.replaced,
        // Names may have been filled in since.
        game: { ...state.replaced.game, tags: game.tags },
        replaced: null,
        isCut: false,
      };

    case 'boardFlipped':
      return { ...state, orientation: state.orientation === 'white' ? 'black' : 'white' };

    case 'tagChanged':
      return {
        ...state,
        keep: true,
        game: { ...game, tags: { ...game.tags, [action.tag]: action.value } },
        guesses: state.guesses.filter((color) => color !== action.tag),
      };

    case 'resultChanged':
      return { ...state, keep: true, game: { ...game, result: action.result } };
  }
}
