import { useEffect, useState } from 'react';
import { useLibrary } from '../../app/library-context';
import { useSession, useSessionDispatch } from '../../app/session-context';
import { gameFromMoves, type Game } from '../../core/chess/game';
import { doubtfulMoves } from '../../core/reconstruction/doubts';
import { SheetReader } from '../../services/scoresheet/sheet-reader';
import type { SavedSheet, Store } from '../../services/storage';
import { openBefore, openSheet } from './open-sheet';
import { readGame, type Cells } from './read-game';

/**
 * Changing a move on the board cuts off the moves after it. If the game came from a photo,
 * this reads them again, now that the position is another one. Playing on meanwhile starts
 * it afresh, with the new move included.
 */
export function useRestOfScan() {
  const { id, game, isCut } = useSession();
  const dispatch = useSessionDispatch();
  const { store } = useLibrary();
  const [status, setStatus] = useState<{ game: Game; state: 'reading' | 'failed' } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!isCut) return;
    const stopping = new AbortController();
    const { signal } = stopping;
    const update = (state: 'reading' | 'failed') => {
      if (!signal.aborted) setStatus({ game, state });
    };
    readRest(store, id, game, signal, () => update('reading')).then(
      (rest) => {
        if (rest && !signal.aborted) dispatch({ type: 'restRead', ...rest });
      },
      (error: unknown) => {
        if (signal.aborted) return;
        console.error('The rest of the game could not be read:', error);
        update('failed');
      },
    );
    return () => stopping.abort();
  }, [store, dispatch, id, game, isCut, attempt]);

  return {
    // A status from before the last move says nothing about this game.
    state: isCut && status?.game === game ? status.state : ('none' as const),
    retry: () => setAttempt(attempt + 1),
    /** The photo's side of undoing a change. */
    undo: () => {
      // Until the rest has been read, no decision has been saved.
      if (isCut) return;
      undoDecisions(store, id).catch((error: unknown) => console.error('Saving the scan failed:', error));
    },
  };
}

/** Null if this game did not come from a photo. */
async function readRest(
  store: Store,
  id: string,
  game: Game,
  signal: AbortSignal,
  onStart: () => void,
): Promise<{ game: Game; doubts: number[] } | null> {
  const scan = await store.scan(id);
  // With changed photos, the scan screen has to finish first.
  if (signal.aborted || !scan?.decisions.delivered) return null;
  onStart();
  const known = game.moves.map(({ san }) => san);
  const decisions = { ...scan.decisions, known };
  const found = await readGame(await cellsOf(scan.sheets, signal), decisions, signal);
  await store.saveScan({
    ...scan,
    previous: scan.decisions,
    decisions: { ...decisions, notations: found.notations },
  });
  // More moves may have been played than there are on the sheet.
  if (found.moves.length < known.length) return { game, doubts: [] };
  return {
    game: gameFromMoves(found.moves.map(({ san }) => san)),
    doubts: doubtfulMoves(found.moves, known.length),
  };
}

async function undoDecisions(store: Store, id: string): Promise<void> {
  const scan = await store.scan(id);
  if (!scan?.previous) return;
  const { previous, ...rest } = scan;
  await store.saveScan({ ...rest, decisions: previous });
}

/** After the page was reloaded, the photos have to be opened again. */
async function cellsOf(sheets: readonly SavedSheet[], signal: AbortSignal): Promise<Cells[]> {
  const reader = new SheetReader();
  const stop = () => reader.close();
  signal.addEventListener('abort', stop, { once: true });
  try {
    const opened: Cells[] = [];
    for (const sheet of sheets) {
      opened.push((openBefore(sheet) ?? (await openSheet(reader, sheet))).reading.cells);
    }
    return opened;
  } finally {
    signal.removeEventListener('abort', stop);
    reader.close();
  }
}
