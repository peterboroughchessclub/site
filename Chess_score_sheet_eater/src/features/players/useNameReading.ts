import { useEffect, useState } from 'react';
import { useLibrary } from '../../app/library-context';
import { useSession, useSessionDispatch } from '../../app/session-context';
import type { Players } from '../../services/names/messages';
import { canReadNames, readNames, type FoundNames } from '../../services/names/read-names';
import type { GrayImage } from '../../services/scoresheet/pipeline';
import { knownNames } from './known-names';

/**
 * By photo. Reading goes on when the user leaves for the board, and coming back does not
 * start it again.
 */
const readings = new WeakMap<Blob, Promise<FoundNames>>();

export type NameStatus = 'waiting' | 'reading' | 'read' | 'failed';

/** Fills in the players' names of the current game from its photo. */
export function useNameReading(photo: Blob | undefined, images: Players<GrayImage> | null) {
  const { id, game } = useSession();
  const { games } = useLibrary();
  const dispatch = useSessionDispatch();
  const [status, setStatus] = useState<{ photo: Blob; now: NameStatus } | null>(null);
  const { White, Black } = game.tags;

  function follow(own: Blob, reading: Promise<FoundNames>, isCurrent = () => true) {
    const update = (now: NameStatus) => {
      if (isCurrent()) setStatus({ photo: own, now });
    };
    update('reading');
    reading.then(
      () => update('read'),
      () => update('failed'),
    );
  }

  useEffect(() => {
    const reading = photo && readings.get(photo);
    if (!reading) return;
    let left = false;
    follow(photo, reading, () => !left);
    return () => {
      left = true;
    };
  }, [photo]);

  function read() {
    if (!photo || !images) return;
    const reading = readNames({ images, known: knownNames(games) });
    readings.set(photo, reading);
    follow(photo, reading);
    // The session outlives this screen, and ignores names for a game that is no longer open.
    reading.then(
      ({ white, black }) => dispatch({ type: 'namesRead', id, names: { White: white, Black: black } }),
      (error: unknown) => console.error('The names could not be read:', error),
    );
  }

  return {
    status: photo && status?.photo === photo ? status.now : ('waiting' as const),
    read,
    /** Reads them unless that was done, or someone has filled in a name. */
    readOnce: () => {
      if (canReadNames && photo && !readings.has(photo) && White === undefined && Black === undefined) read();
    },
  };
}
