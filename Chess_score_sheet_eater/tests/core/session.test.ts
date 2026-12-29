import { describe, expect, it } from 'vitest';
import { applyMove, createGame, fenAtPly } from '../../src/core/chess/game';
import {
  newSession,
  sessionReducer,
  type Session,
  type SessionAction,
} from '../../src/core/chess/session';

const initialSession = newSession('first');

const run = (state: Session, ...actions: SessionAction[]) => actions.reduce(sessionReducer, state);

function playSan(state: Session, ...sans: string[]): Session {
  return sans.reduce((current, san) => {
    const move = applyMove(fenAtPly(current.game, current.ply), san);
    if (!move) throw new Error(`Illegal test move: ${san}`);
    return sessionReducer(current, { type: 'movePlayed', move });
  }, state);
}

const sans = (state: Session) => state.game.moves.map((move) => move.san);

describe('sessionReducer', () => {
  it('follows the game as moves are played', () => {
    const state = playSan(initialSession, 'e4', 'e5');
    expect(state.ply).toBe(2);
    expect(state.replaced).toBeNull();
  });

  it('keeps navigation inside the game', () => {
    const state = playSan(initialSession, 'e4', 'e5');
    expect(run(state, { type: 'steppedBy', delta: 5 }).ply).toBe(2);
    expect(run(state, { type: 'steppedBy', delta: -5 }).ply).toBe(0);
    expect(run(state, { type: 'wentToPly', ply: Infinity }).ply).toBe(2);
  });

  it('steps forward when the recorded move is played again', () => {
    const start = run(playSan(initialSession, 'e4', 'e5', 'Nf3'), { type: 'wentToPly', ply: 0 });
    const state = playSan(start, 'e4');
    expect(state.ply).toBe(1);
    expect(sans(state)).toEqual(['e4', 'e5', 'Nf3']);
  });

  it('can undo a move that replaced the rest of the game', () => {
    const start = run(playSan(initialSession, 'e4', 'e5', 'Nf3'), { type: 'wentToPly', ply: 1 });
    const branched = playSan(start, 'c5');
    expect(sans(branched)).toEqual(['e4', 'c5']);

    const undone = run(branched, { type: 'replacementUndone' });
    expect(sans(undone)).toEqual(['e4', 'e5', 'Nf3']);
    expect(undone.ply).toBe(1);
    expect(undone.replaced).toBeNull();
  });

  it('keeps a game only once it has changed, unless told to', () => {
    const { game } = playSan(initialSession, 'e4', 'e5');
    const sample = run(initialSession, { type: 'gameOpened', id: 'sample', keep: false, game });
    // Stepping through it changes nothing.
    const stepped = playSan(sample, 'e4');
    expect(stepped).toMatchObject({ id: 'sample', keep: false, ply: 1 });
    expect(playSan(stepped, 'c5').keep).toBe(true);
    expect(run(sample, { type: 'resultChanged', result: '1-0' })).toMatchObject({
      keep: true,
      game: { result: '1-0' },
    });
    const imported = { type: 'gameOpened', id: 'new', keep: true, game: createGame() } as const;
    expect(run(initialSession, imported)).toMatchObject({ id: 'new', keep: true, ply: 0 });
  });

  it('forgets the doubts about moves that were replaced, until that is undone', () => {
    const { game } = playSan(initialSession, 'e4', 'e5', 'Nf3');
    const read = { type: 'gameOpened', id: 'scan', keep: true, game, ply: 1, doubts: [0, 1, 2] } as const;
    const changed = playSan(run(initialSession, read), 'c5');
    expect(changed.doubts).toEqual([0]);
    expect(run(changed, { type: 'replacementUndone' }).doubts).toEqual([0, 1, 2]);
  });

  it('edits tags without touching the moves', () => {
    const state = run(playSan(initialSession, 'e4'), {
      type: 'tagChanged',
      tag: 'White',
      value: 'Ann',
    });
    expect(state.game.tags['White']).toBe('Ann');
    expect(sans(state)).toEqual(['e4']);
  });
});
