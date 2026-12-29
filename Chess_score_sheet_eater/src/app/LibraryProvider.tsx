import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import type { SavedGame, Store } from '../services/storage';
import { LibraryContext, type Library } from './library-context';

interface LibraryProviderProps {
  store: Store;
  /** The games in the store, loaded before the first render. */
  initialGames: readonly SavedGame[];
  children: ReactNode;
}

/** All games are kept in memory too, so screens need not wait for the database. */
export function LibraryProvider({ store, initialGames, children }: LibraryProviderProps) {
  const [games, setGames] = useState(initialGames);
  const [lasting, setLasting] = useState(store.lasting);
  const askedToPersist = useRef(false);

  const write = useCallback((work: Promise<void>) => {
    work.catch((error: unknown) => {
      // Most likely the disk is full. The game is still in memory.
      console.error('Saving failed:', error);
      setLasting(false);
    });
  }, []);

  const save = useCallback<Library['save']>(
    (game) => {
      const saved = { ...game, savedAt: Date.now() };
      setGames((others) => [saved, ...others.filter(({ id }) => id !== game.id)]);
      write(store.saveGame(saved));
      if (store.lasting && !askedToPersist.current) {
        askedToPersist.current = true;
        // Otherwise a browser short of space may clear the database without asking.
        void navigator.storage?.persist?.().catch(() => undefined);
      }
    },
    [store, write],
  );

  const remove = useCallback<Library['remove']>(
    (id) => {
      setGames((others) => others.filter((game) => game.id !== id));
      write(store.deleteGame(id));
    },
    [store, write],
  );

  const library = useMemo(
    () => ({ games, store, lasting, save, remove }),
    [games, store, lasting, save, remove],
  );
  return <LibraryContext value={library}>{children}</LibraryContext>;
}
