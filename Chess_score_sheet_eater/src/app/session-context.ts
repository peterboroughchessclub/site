import { createContext, use, type Dispatch } from 'react';
import type { Session, SessionAction } from '../core/chess/session';

// Two contexts, because `dispatch` never changes: a component that only sends
// actions does not re-render each time the game does.
export const SessionContext = createContext<Session | null>(null);
export const SessionDispatchContext = createContext<Dispatch<SessionAction> | null>(null);

export function useSession(): Session {
  const session = use(SessionContext);
  if (!session) throw new Error('useSession must be used inside <SessionProvider>');
  return session;
}

export function useSessionDispatch(): Dispatch<SessionAction> {
  const dispatch = use(SessionDispatchContext);
  if (!dispatch) throw new Error('useSessionDispatch must be used inside <SessionProvider>');
  return dispatch;
}
