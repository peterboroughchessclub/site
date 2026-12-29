import { describe, expect, it } from 'vitest';
import { gameFromMoves } from '../../src/core/chess/game';
import { newSession, sessionReducer, type SessionAction } from '../../src/core/chess/session';

const run = (...actions: SessionAction[]) => actions.reduce(sessionReducer, newSession('own'));
const read = (White: string | null, Black: string | null, id = 'own') =>
  ({ type: 'namesRead', id, names: { White, Black } }) as const;
const type = (tag: string, value: string) => ({ type: 'tagChanged', tag, value }) as const;

describe('names read from a photo', () => {
  it('are guesses until someone confirms or changes them', () => {
    const state = run(read('Anna', 'Bbo'));
    expect(state.guesses).toEqual(['White', 'Black']);
    expect(run(read('Anna', 'Bbo'), { type: 'nameConfirmed', color: 'White' }).guesses).toEqual(['Black']);
    expect(run(read('Anna', 'Bbo'), type('Black', 'Bob')).guesses).toEqual(['White']);
  });

  it('replace an earlier guess, but not what someone typed or confirmed', () => {
    const typed = run(type('White', 'Carla'), read('Anna', 'Bbo'), read('Anna', 'Bob'));
    expect(typed.game.tags).toEqual({ White: 'Carla', Black: 'Bob' });
    const confirmed = run(read('Anna', null), { type: 'nameConfirmed', color: 'White' }, read('Hanna', null));
    expect(confirmed.game.tags).toEqual({ White: 'Anna' });
  });

  it('are ignored for a game that is no longer open, and so are its moves', () => {
    expect(run(read('Anna', 'Bob', 'other')).game.tags).toEqual({});
    const late = { type: 'scanRead', id: 'other', game: gameFromMoves(['e4']), doubts: [] } as const;
    expect(run(late).game.moves).toEqual([]);
  });

  it('stay when the moves are read again, or a change of a move is undone', () => {
    const scan = { type: 'scanRead', id: 'own', game: gameFromMoves(['e4', 'e5']), doubts: [1] } as const;
    const again = run(read('Anna', null), scan);
    expect(again).toMatchObject({ game: { tags: { White: 'Anna' } }, guesses: ['White'], doubts: [1] });

    const move = gameFromMoves(['d4']).moves[0];
    if (!move) throw new Error('no move');
    const undone = run(scan, { type: 'movePlayed', move }, type('White', 'Anna'), { type: 'replacementUndone' });
    expect(undone.game.tags).toEqual({ White: 'Anna' });
    expect(undone.game.moves).toHaveLength(2);
  });
});
