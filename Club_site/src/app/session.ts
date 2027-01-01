import { useSyncExternalStore } from 'react';
import { passwordKey } from '../core/password';
import { ask, AskError } from './service';

export interface User {
  id: number;
  name: string;
  isAdmin: 0 | 1;
}

interface Session {
  token: string;
  user: User;
  /** The service did not accept the token any more. What is on the screen stays, so that nothing typed is lost. */
  isOver?: true;
}

const KEY = 'club.session';
const listeners = new Set<() => void>();
let text = read();
let session = parse(text);

function read(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

function parse(stored: string | null): Session | null {
  try {
    return stored ? (JSON.parse(stored) as Session) : null;
  } catch {
    return null;
  }
}

function set(next: Session | null) {
  session = next;
  text = next && JSON.stringify(next);
  try {
    if (text) localStorage.setItem(KEY, text);
    else localStorage.removeItem(KEY);
  } catch {
    // Then the sign-in lasts as long as the page.
  }
  for (const listener of listeners) listener();
}

if (typeof window !== 'undefined') {
  // Signing in or out in another tab counts here too.
  window.addEventListener('storage', ({ key }) => {
    if (key !== KEY && key !== null) return;
    text = read();
    session = parse(text);
    for (const listener of listeners) listener();
  });
}

export function useSession(): Session | null {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => session,
    // Finished pages are those of a visitor who did not sign in.
    () => null,
  );
}

export async function signIn(name: string, password: string): Promise<void> {
  const key = await passwordKey(name, password);
  set(await ask<Session>('/sign-in', { method: 'POST', body: { name: name.trim(), key } }));
}

export async function signOut(): Promise<void> {
  try {
    if (session && !session.isOver) await askAsEditor('/me/session', { method: 'DELETE' });
  } finally {
    // Without a connection, too: this computer must forget it.
    set(null);
  }
}

/** Asks for something that only people who signed in may do. */
export async function askAsEditor<T = undefined>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
  const used = session;
  try {
    return await ask<T>(path, { ...options, headers: { Authorization: `Bearer ${used?.token ?? ''}` } });
  } catch (error) {
    if (!(error instanceof AskError) || error.status !== 401) throw error;
    // Unless someone signed in again in the meantime.
    if (used && session === used) set({ ...used, isOver: true });
    throw new AskError('Your sign-in has ended. Sign in again in another tab, then come back and repeat this.', 401);
  }
}
