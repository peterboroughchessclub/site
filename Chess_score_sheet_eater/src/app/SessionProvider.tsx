import { useEffect, useReducer, type ReactNode } from 'react';
import { newSession, sessionReducer, type Session } from '../core/chess/session';
import type { SavedGame } from '../services/storage';
import { newId, useLibrary } from './library-context';
import { SessionContext, SessionDispatchContext } from './session-context';

export function SessionProvider({ children }: { children: ReactNode }) {
  const { games, save } = useLibrary();
  // Continues with the last game. The third argument runs only once, for the first state.
  const [session, dispatch] = useReducer(sessionReducer, games[0], startWith);

  const { id, keep, game, ply, doubts, isCut, guesses } = session;
  useEffect(() => {
    if (keep && game.moves.length > 0) save({ id, game, ply, doubts, isCut, guesses });
  }, [id, keep, game, ply, doubts, isCut, guesses, save]);

  return (
    <SessionContext value={session}>
      <SessionDispatchContext value={dispatch}>{children}</SessionDispatchContext>
    </SessionContext>
  );
}

function startWith(last: SavedGame | undefined): Session {
  if (!last) return newSession(newId());
  const { id, game, ply, doubts = [], isCut = false, guesses = [] } = last;
  return { ...newSession(id), keep: true, game, ply, doubts, isCut, guesses };
}
