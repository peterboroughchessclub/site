import { createContext, use } from 'react';
import type { SavedGame, Store } from '../services/storage';

export interface Library {
  /** Most recently used first. */
  readonly games: readonly SavedGame[];
  readonly store: Store;
  /** False if the browser cannot keep anything, or has just refused to. */
  readonly lasting: boolean;
  readonly save: (game: Omit<SavedGame, 'savedAt'>) => void;
  readonly remove: (id: string) => void;
}

export const LibraryContext = createContext<Library | null>(null);

export function useLibrary(): Library {
  const library = use(LibraryContext);
  if (!library) throw new Error('useLibrary must be used inside <LibraryProvider>');
  return library;
}

/** Not `crypto.randomUUID`, which is missing when a phone opens the app over plain http. */
export function newId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}
