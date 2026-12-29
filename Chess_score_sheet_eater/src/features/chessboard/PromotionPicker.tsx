import { useEffect, useRef } from 'react';
import { defaultPieces } from 'react-chessboard';
import type { Color, PromotionPiece } from '../../core/chess/game';
import styles from './PromotionPicker.module.css';

const CHOICES: readonly { piece: PromotionPiece; name: string }[] = [
  { piece: 'q', name: 'Queen' },
  { piece: 'r', name: 'Rook' },
  { piece: 'b', name: 'Bishop' },
  { piece: 'n', name: 'Knight' },
];

interface PromotionPickerProps {
  color: Color;
  onPick: (piece: PromotionPiece) => void;
  onCancel: () => void;
}

export function PromotionPicker({ color, onPick, onCancel }: PromotionPickerProps) {
  const dialog = useRef<HTMLDialogElement>(null);

  // showModal() is imperative: there is no HTML attribute for it. Effects exist to
  // connect React to things like this. The native <dialog> then provides the focus
  // trap, the Escape key and the backdrop.
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return (
    <dialog ref={dialog} className={styles.dialog} aria-label="Promote pawn to" onCancel={onCancel}>
      <div className={styles.choices}>
        {CHOICES.map(({ piece, name }) => (
          <button key={piece} type="button" aria-label={name} onClick={() => onPick(piece)}>
            {defaultPieces[`${color}${piece.toUpperCase()}`]?.()}
          </button>
        ))}
      </div>
    </dialog>
  );
}
