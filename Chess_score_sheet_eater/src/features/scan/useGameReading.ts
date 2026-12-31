import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { messageOf } from '../../core/message-of';
import { gameFromMoves } from '../../core/chess/game';
import type { Notation } from '../../core/recognition/notation';
import type { CastlingSan } from '../../core/recognition/reading';
import { movesBeforeCastling } from '../../core/reconstruction/castling';
import type { FoundGame } from '../../services/reconstruction/messages';
import type { Decisions } from '../../services/storage';
import { readGame, recall, remember, type Cells, type Progress } from './read-game';

const STARTING: Progress = { step: 'searching', done: 0, total: 1 };

/** Why there is a game: the photo was read, a move was changed, or moves were only confirmed. */
export type News = 'read' | 'corrected' | 'checked';

interface ReadingOptions {
  /** Changes whenever the cells do, which starts all of this afresh. */
  readonly key: string;
  /** Whether there are cells to read. */
  readonly ready: boolean;
  /** The game as it was read before, if that still holds. */
  readonly saved: FoundGame | null;
  /** The moves on the board, and whether the later ones were cut off and have to be read again. */
  readonly onBoard: readonly string[];
  readonly isCut: boolean;
  /** These belong to the caller, who keeps them when the sheets change. */
  readonly decisions: Decisions;
  readonly onDecide: (decisions: Decisions) => void;
  readonly onFound: (found: FoundGame, decisions: Decisions, news: News) => void;
}

interface State {
  readonly key: string;
  readonly found: FoundGame | null;
  readonly progress: Progress | null;
  readonly error: string | null;
}

/** Reads the game that some cells hold, without being asked, and again after each correction. */
export function useGameReading(sheets: readonly Cells[], options: ReadingOptions) {
  const { key, ready, saved, onBoard, isCut, decisions, onDecide, onFound } = options;
  const fresh = (): State => {
    const found = recall(sheets, decisions) ?? (decisions.delivered ? saved : null);
    return { key, found, progress: ready && !found ? STARTING : null, error: null };
  };
  const [state, setState] = useState(fresh);
  // Set while rendering, so that nobody sees the game of the old cells beside the new ones.
  if (state.key !== key) setState(fresh());
  const { found, progress, error } = state;
  const update = (change: Partial<State>) =>
    setState((before) => (before.key === key ? { ...before, ...change } : before));
  const running = useRef<AbortController | null>(null);
  /** For trying again. */
  const lastNews = useRef<News>('read');

  /** @param news what to tell the caller, or null to only show the result here */
  async function search(using: Decisions, news: News | null) {
    running.current?.abort();
    const { signal } = (running.current = new AbortController());
    if (news) lastNews.current = news;
    update({ progress: STARTING, error: null });
    try {
      let game = await readGame(sheets, using, signal, (next) => update({ progress: next }));
      const isOther = game.moves.map(({ san }) => san).join() !== onBoard.join();
      // A newer version of the app may read an old photo differently. The board stays as it was left.
      if (!news && isOther) game = await readGame(sheets, { ...using, known: onBoard }, signal);
      update({ found: game, progress: null });
      if (news) onFound(game, { ...using, notations: game.notations }, news);
    } catch (failure) {
      if (signal.aborted) return;
      console.error('The game could not be read:', failure);
      update({ progress: null, error: messageOf(failure) });
    }
  }

  // An effect event sees the latest props and state without making the effect run again.
  const resume = useEffectEvent(() => {
    if (!ready) return;
    if (!decisions.delivered) {
      if (found) onFound(found, { ...decisions, notations: found.notations }, 'read');
      else void search(decisions, 'read');
    } else if (isCut) {
      const next = { ...decisions, known: onBoard, corrected: correctedWith(onBoard.length - 1) };
      onDecide(next);
      void search(next, 'corrected');
    } else if (!found) {
      void search(decisions, null);
    }
  });
  useEffect(() => {
    let left = false;
    // Not at once: it may change what was just shown.
    queueMicrotask(() => {
      if (!left) resume();
    });
    return () => {
      left = true;
      running.current?.abort();
    };
  }, [key]);

  /** Notations that were found stay as they are, so that they are not searched for again. */
  const current = { ...decisions, notations: found?.notations ?? decisions.notations };
  function decide(change: Partial<Decisions>, news: News = 'read') {
    const next = { ...current, ...change };
    onDecide(next);
    void search(next, news);
  }
  /** What was said about castling in other cells than those of this move. */
  const castlingElsewhere = (ply: number) => {
    const cells = found?.moves[ply]?.cells ?? [];
    return decisions.castling?.filter(({ sheet, cell }) => cells[sheet] !== cell);
  };
  const upTo = (ply: number) => onBoard.slice(0, ply);
  function correctedWith(ply: number): readonly number[] {
    return [...new Set([...(decisions.corrected ?? []), ply])].sort((a, b) => a - b);
  }

  return {
    found,
    progress,
    error,
    retry: () => decide({}, lastNews.current),
    setNotation: (sheet: number, notation: Notation) =>
      decide({ notations: current.notations.map((own, index) => (index === sheet ? notation : own)) }),
    /** This move and all before it are right. Nothing changes, so nothing is searched. */
    confirm: (ply: number) => {
      if (!found || ply < decisions.known.length) return;
      const next = { ...current, known: upTo(ply + 1) };
      remember(sheets, next, found);
      onDecide(next);
      onFound(found, next, 'checked');
    },
    /** All moves before this one are right, but this one should be `san`. */
    correct: (ply: number, san: string) =>
      decide(
        { known: [...upTo(ply), san], castling: castlingElsewhere(ply), corrected: correctedWith(ply) },
        'corrected',
      ),
    /** Goes back to how it was before a correction. */
    restore: (before: { readonly decisions: Decisions; readonly found: FoundGame }) => {
      running.current?.abort();
      remember(sheets, before.decisions, before.found);
      onDecide(before.decisions);
      update({ found: before.found, progress: null, error: null });
    },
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

export type GameReading = ReturnType<typeof useGameReading>;
