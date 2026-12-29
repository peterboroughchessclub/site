import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { gameFromMoves } from '../../core/chess/game';
import type { Notation } from '../../core/recognition/notation';
import type { CastlingSan } from '../../core/recognition/reading';
import { movesBeforeCastling } from '../../core/reconstruction/castling';
import type { FoundGame } from '../../services/reconstruction/messages';
import type { Decisions } from '../../services/storage';
import { readGame, recall, remember, type Cells, type Progress } from './read-game';

const STARTING: Progress = { step: 'searching', done: 0, total: 1 };

interface ReadingOptions {
  /** Whether to start at once. */
  readonly ready: boolean;
  /** These belong to the caller, who keeps them when the sheets change. */
  readonly decisions: Decisions;
  readonly onDecide: (decisions: Decisions) => void;
  readonly onFound: (found: FoundGame, decisions: Decisions) => void;
}

export function useGameReading(
  sheets: readonly Cells[],
  { ready, decisions, onDecide, onFound }: ReadingOptions,
) {
  const [found, setFound] = useState(() => recall(sheets, decisions));
  const [progress, setProgress] = useState<Progress | null>(ready && !found ? STARTING : null);
  const [error, setError] = useState<string | null>(null);
  const running = useRef<AbortController | null>(null);

  /** @param isNews whether to tell the caller, and not only show the result here */
  async function search(using: Decisions, isNews: boolean) {
    running.current?.abort();
    const { signal } = (running.current = new AbortController());
    try {
      const game = await readGame(sheets, using, signal, setProgress);
      setFound(game);
      setError(null);
      if (isNews) onFound(game, { ...using, notations: game.notations });
    } catch (failure) {
      if (signal.aborted) return;
      setError(failure instanceof Error ? failure.message : String(failure));
    }
    setProgress(null);
  }

  // An effect event sees the latest props and state without making the effect run again.
  const resume = useEffectEvent(() => {
    if (!ready) return;
    if (!found) void search(decisions, !decisions.delivered);
    else if (!decisions.delivered) onFound(found, { ...decisions, notations: found.notations });
  });
  useEffect(() => {
    resume();
    return () => running.current?.abort();
  }, []);

  /** Notations that were found stay as they are, so that they are not searched for again. */
  const current = { ...decisions, notations: found?.notations ?? decisions.notations };
  function decide(change: Partial<Decisions>) {
    const next = { ...current, ...change };
    onDecide(next);
    setProgress(STARTING);
    void search(next, true);
  }
  /** What was said about castling in other cells than those of this move. */
  const castlingElsewhere = (ply: number) => {
    const cells = found?.moves[ply]?.cells ?? [];
    return decisions.castling?.filter(({ sheet, cell }) => cells[sheet] !== cell);
  };
  const upTo = (ply: number) => found?.moves.slice(0, ply).map(({ san }) => san) ?? [];

  return {
    found,
    progress,
    error,
    retry: () => decide({}),
    setNotation: (sheet: number, notation: Notation) =>
      decide({ notations: current.notations.map((own, index) => (index === sheet ? notation : own)) }),
    /** This move and all before it are right. Nothing changes, so nothing is searched. */
    confirm: (ply: number) => {
      if (!found || ply < decisions.known.length) return;
      const next = { ...current, known: upTo(ply + 1) };
      remember(sheets, next, found);
      onDecide(next);
      onFound(found, next);
    },
    /** All moves before this one are right, but this one should be `san`. */
    correct: (ply: number, san: string) => decide({ known: [...upTo(ply), san], castling: castlingElsewhere(ply) }),
    /**
     * This is castling, although it seems impossible here. So an earlier move must be wrong,
     * perhaps even one that was confirmed.
     */
    castle: (ply: number, san: CastlingSan) => {
      const cells = found?.moves[ply]?.cells ?? [];
      decide({
        known: decisions.known.slice(0, movesBeforeCastling(gameFromMoves(upTo(ply)), ply, san)),
        castling: [
          ...(castlingElsewhere(ply) ?? []),
          ...cells.flatMap((cell, sheet) => (cell === null ? [] : [{ sheet, cell, san }])),
        ],
      });
    },
    /** The cells from this move on hold no moves. */
    endBefore: (ply: number) =>
      decide({
        known: decisions.known.slice(0, ply),
        ends: sheets.map((_, sheet) => {
          const later = found?.moves.slice(ply).map(({ cells }) => cells[sheet] ?? null) ?? [];
          return later.find((cell) => cell !== null) ?? decisions.ends[sheet] ?? null;
        }),
      }),
    restoreEnd: () => decide({ ends: sheets.map(() => null) }),
  };
}

