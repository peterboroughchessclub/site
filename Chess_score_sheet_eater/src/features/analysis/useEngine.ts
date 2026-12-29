import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { positionStatus } from '../../core/chess/game';
import { EngineClient, type EngineState } from '../../services/engine-client';
import { connectWorker } from '../../services/stockfish';
import { LIMITS, type EngineSettings } from './engine-settings';

/**
 * Keeps an engine analysing `fen` while the component is on screen.
 *
 * The client is an ordinary object living outside React. Three hooks join them up:
 * useState holds one client for the life of the component, useSyncExternalStore
 * re-renders when the client's state changes, and useEffect tells it what to do.
 */
export function useEngine(
  fen: string,
  { enabled, limit, lines }: EngineSettings,
): EngineState & { retry: () => void } {
  const [client] = useState(() => new EngineClient(connectWorker));
  const state = useSyncExternalStore(client.subscribe, client.getState);

  const update = useCallback(() => {
    const limits = LIMITS[limit];
    if (!enabled || !limits) return;
    if (positionStatus(fen).kind === 'playing') client.analyse({ fen, lines, limit: limits.limit });
    else client.stop();
  }, [client, enabled, fen, limit, lines]);

  useEffect(update, [update]);

  // Separate from the effect above, so changing position does not restart the engine.
  // Turning the engine off or leaving the page runs the clean-up, which ends the worker.
  useEffect(() => {
    if (enabled) return () => client.shutDown();
  }, [client, enabled]);

  return {
    ...state,
    // For one render after a move, the client still holds the previous position's result.
    analysis: state.analysis?.fen === fen ? state.analysis : null,
    retry: update,
  };
}
