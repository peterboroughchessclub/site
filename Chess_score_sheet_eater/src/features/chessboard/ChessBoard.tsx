import { useState, type CSSProperties } from 'react';
import { Chessboard } from 'react-chessboard';
import {
  applyMove,
  legalTargets,
  type MoveInput,
  type PlayedMove,
  type PromotionPiece,
  type Square,
} from '../../core/chess/game';
import styles from './ChessBoard.module.css';
import { PromotionPicker } from './PromotionPicker';

interface ChessBoardProps {
  fen: string;
  orientation: 'white' | 'black';
  lastMove?: PlayedMove | undefined;
  /** A move to point out, in UCI notation (e2e4). */
  suggestion?: string | undefined;
  onMove: (move: PlayedMove) => void;
}

const LIGHT = { backgroundColor: 'var(--square-light)' };
const DARK = { backgroundColor: 'var(--square-dark)' };
const NOTATION = { color: '#1b2429', opacity: 0.65 };

/**
 * The only component that knows about react-chessboard. It turns drags and clicks
 * into legal moves; the rest of the app sees just `fen` in and `onMove` out.
 */
export function ChessBoard({ fen, orientation, lastMove, suggestion, onMove }: ChessBoardProps) {
  // Both are stored with the position they belong to. When `fen` changes they stop
  // matching and are ignored, so no effect is needed to reset them.
  const [selection, setSelection] = useState<{ fen: string; square: Square } | null>(null);
  const [promotion, setPromotion] = useState<{ fen: string; from: Square; to: Square } | null>(
    null,
  );

  const selected = selection?.fen === fen ? selection.square : null;
  const promoting = promotion?.fen === fen ? promotion : null;
  const targets = selected ? legalTargets(fen, selected) : [];

  function play(input: MoveInput): boolean {
    const move = applyMove(fen, input);
    if (move) onMove(move);
    return move !== null;
  }

  /** Returns true if the piece should stay where it was dropped. */
  function tryMove(from: Square, to: Square): boolean {
    const target = legalTargets(fen, from).find((candidate) => candidate.to === to);
    if (!target) return false;
    setSelection(null);
    if (target.isPromotion) {
      setPromotion({ fen, from, to });
      return false;
    }
    return play({ from, to });
  }

  function handleSquareClick(square: Square) {
    if (selected && selected !== square && tryMove(selected, square)) return;
    if (selected && targets.some((target) => target.to === square)) return;
    const canMove = square !== selected && legalTargets(fen, square).length > 0;
    setSelection(canMove ? { fen, square } : null);
  }

  function handlePromotion(piece: PromotionPiece) {
    if (promoting) play({ from: promoting.from, to: promoting.to, promotion: piece });
    setPromotion(null);
  }

  const squareStyles: Record<string, CSSProperties> = {};
  if (lastMove) {
    squareStyles[lastMove.from] = { backgroundColor: 'var(--square-last)' };
    squareStyles[lastMove.to] = { backgroundColor: 'var(--square-last)' };
  }
  if (selected) squareStyles[selected] = { backgroundColor: 'var(--square-selected)' };
  for (const { to, isCapture } of targets) {
    squareStyles[to] = {
      ...squareStyles[to],
      backgroundImage: isCapture
        ? 'radial-gradient(circle, transparent 58%, var(--square-target) 60%)'
        : 'radial-gradient(circle, var(--square-target) 18%, transparent 20%)',
    };
  }

  return (
    <div className={styles.board}>
      <Chessboard
        options={{
          id: 'main-board',
          position: fen,
          boardOrientation: orientation,
          animationDurationInMs: 160,
          lightSquareStyle: LIGHT,
          darkSquareStyle: DARK,
          lightSquareNotationStyle: NOTATION,
          darkSquareNotationStyle: NOTATION,
          squareStyles,
          arrows: suggestion
            ? [
                {
                  startSquare: suggestion.slice(0, 2),
                  endSquare: suggestion.slice(2, 4),
                  color: 'var(--arrow)',
                },
              ]
            : [],
          canDragPiece: ({ square }) =>
            square !== null && legalTargets(fen, square as Square).length > 0,
          // The library types squares as plain strings; they are always a1 to h8 here.
          onSquareClick: ({ square }) => handleSquareClick(square as Square),
          onPieceDrop: ({ sourceSquare, targetSquare }) =>
            targetSquare !== null && tryMove(sourceSquare as Square, targetSquare as Square),
        }}
      />
      {promoting && (
        <PromotionPicker
          color={promoting.to.endsWith('8') ? 'w' : 'b'}
          onPick={handlePromotion}
          onCancel={() => setPromotion(null)}
        />
      )}
    </div>
  );
}
