import { useEffect, useRef } from 'react';
import { Button } from '../../components/Button';
import { GrayCanvas } from '../../components/GrayCanvas';
import { fenAtPly, type Game } from '../../core/chess/game';
import type { CastlingSan } from '../../core/recognition/reading';
import { impossibleCastling } from '../../core/reconstruction/castling';
import { isSure } from '../../core/reconstruction/doubts';
import type { ReconstructedMove } from '../../core/reconstruction/reconstruct';
import type { GrayImage } from '../../core/scoresheet/image';
import { ChessBoard } from '../chessboard/ChessBoard';
import styles from './GameReview.module.css';

interface MoveCheckProps {
  game: Game;
  ply: number;
  move: ReconstructedMove;
  /** The handwriting, from each sheet that has this move. */
  crops: readonly { readonly image: GrayImage; readonly sheet: number }[];
  sheetCount: number;
  onConfirm: () => void;
  onCorrect: (san: string) => void;
  onCastle: (san: CastlingSan) => void;
  onEnd: () => void;
}

/** Nobody can castle before their fourth move, counting both sides from 0. */
const EARLIEST_CASTLING = 6;

/** One move: the handwriting, the likeliest readings, and a board for anything else. */
export function MoveCheck(props: MoveCheckProps) {
  const { game, ply, move, crops, sheetCount, onConfirm, onCorrect, onCastle, onEnd } = props;
  const proposed = game.moves[ply];
  const castling = ply < EARLIEST_CASTLING || crops.length === 0 ? [] : impossibleCastling(game, ply);
  const reason = reasonFor(move, crops.length > 0);
  const section = useRef<HTMLElement>(null);
  // The next move to check is often far down the list.
  useEffect(() => {
    // The braces matter: some browsers return a promise here, and React would take whatever
    // an effect returns for its cleanup function. jsdom does not have this method.
    section.current?.scrollIntoView?.({ block: 'start' });
  }, []);
  const side = ply % 2 === 0 ? 'White' : 'Black';
  return (
    <section ref={section} className={styles.check} aria-label={`Move ${Math.floor(ply / 2) + 1}, ${side}`}>
      <div className={styles.evidence}>
        {crops.map(({ image, sheet }) => (
          <figure key={sheet} className={styles.evidenceCrop}>
            <GrayCanvas image={image} label="The handwriting" className={styles.crop} />
            {sheetCount > 1 && <figcaption>Sheet {sheet + 1}</figcaption>}
          </figure>
        ))}
        {reason && <p>{reason}</p>}
        <div className={styles.actions}>
          <Button variant="primary" onClick={onConfirm}>
            {move.san} is right
          </Button>
          {move.alternatives.map(({ san, probability }) => (
            <Button key={san} onClick={() => onCorrect(san)}>
              {san} <span className={styles.hint}>{formatShare(probability)}</span>
            </Button>
          ))}
        </div>
        <p className={styles.hint}>
          Something else? Play it on the board. Choosing a move also confirms all the moves before it.
        </p>
        {castling.length > 0 && (
          <div>
            <p className={styles.hint}>
              Does it say castling? After these moves that is not possible, so an earlier one would be wrong.
            </p>
            <div className={styles.actions}>
              {castling.map((san) => (
                <Button key={san} onClick={() => onCastle(san)}>
                  It says {san}
                </Button>
              ))}
            </div>
          </div>
        )}
        {ply > 0 && (
          <div>
            <Button onClick={onEnd}>The game ended before this</Button>
          </div>
        )}
      </div>
      <figure className={styles.position}>
        <ChessBoard
          fen={fenAtPly(game, ply)}
          orientation="white"
          lastMove={game.moves[ply - 1]}
          suggestion={proposed && proposed.from + proposed.to}
          onMove={({ san }) => (san === move.san ? onConfirm() : onCorrect(san))}
        />
        <figcaption>
          {side} to move. The arrow shows {move.san}.
        </figcaption>
      </figure>
    </section>
  );
}

/** The percentage says how likely the move is, but not what makes it uncertain. */
function reasonFor(move: ReconstructedMove, isOnSheet: boolean): string | null {
  if (!isOnSheet) return 'This move seems to be missing from the sheet.';
  const [rival] = move.alternatives;
  if (rival && rival.probability > move.probability) {
    return `Here ${rival.san} seems likelier, but the rest of the game fits ${move.san} better.`;
  }
  if (!move.matchesInk) {
    return isSure(move)
      ? 'The handwriting looks like a different move, but this one fits the game.'
      : 'The handwriting does not look like this move, and the game leaves other options.';
  }
  return isSure(move) ? null : 'More than one move fits both the handwriting and the game.';
}

function formatShare(probability: number): string {
  return probability < 0.01 ? 'under 1%' : `${Math.round(probability * 100)}%`;
}
