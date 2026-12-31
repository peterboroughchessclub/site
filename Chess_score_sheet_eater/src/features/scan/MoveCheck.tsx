import { Button } from '../../components/Button';
import { GrayCanvas } from '../../components/GrayCanvas';
import type { Game } from '../../core/chess/game';
import type { CastlingSan } from '../../core/recognition/reading';
import { impossibleCastling } from '../../core/reconstruction/castling';
import { isSure } from '../../core/reconstruction/doubts';
import type { ReconstructedMove } from '../../core/reconstruction/reconstruct';
import type { GrayImage } from '../../core/scoresheet/image';
import styles from './GameCheck.module.css';

interface MoveCheckProps {
  game: Game;
  ply: number;
  move: ReconstructedMove;
  /** The handwriting, from each sheet that has this move. */
  crops: readonly { readonly image: GrayImage; readonly sheet: number }[];
  sheetCount: number;
  /** How many moves need a check, this one perhaps included. */
  left: number;
  onConfirm: () => void;
  onCorrect: (san: string) => void;
  onCastle: (san: CastlingSan) => void;
  onEnd: () => void;
  onClose: () => void;
}

/** Nobody can castle before their fourth move, counting both sides from 0. */
const EARLIEST_CASTLING = 6;

/** One move: the handwriting and the likeliest readings. Anything else is played on the board beside it. */
export function MoveCheck(props: MoveCheckProps) {
  const { game, ply, move, crops, sheetCount, left, onConfirm, onCorrect, onCastle, onEnd, onClose } = props;
  const castling = ply < EARLIEST_CASTLING || crops.length === 0 ? [] : impossibleCastling(game, ply);
  const reason = reasonFor(move, crops.length > 0);
  const title = `Move ${Math.floor(ply / 2) + 1}, ${ply % 2 === 0 ? 'White' : 'Black'}`;
  return (
    <section className={styles.check} aria-label={title}>
      <div className={styles.bar}>
        <h2 className={styles.checkTitle}>{title}</h2>
        {left > 0 && <span className={styles.hint}>{left} left to check</span>}
      </div>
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
        The arrow on the board shows {move.san}. Something else? Play it on the board. Choosing a move also confirms all
        the moves before it.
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
      <div className={styles.actions}>
        {ply > 0 && <Button onClick={onEnd}>The game ended before this</Button>}
        <Button onClick={onClose}>Close</Button>
      </div>
    </section>
  );
}

/** The percentage says how likely the move is, but not what makes it uncertain. */
function reasonFor(move: ReconstructedMove, isOnSheet: boolean): string | null {
  if (!isOnSheet) {
    return 'This move seems to be missing from the sheet. It is a guess that makes the later moves possible. If you remember another, play it on the board.';
  }
  if (move.says) {
    return `The sheet seems to say ${move.says}, which is not possible here. Perhaps a move before this one was never written down. If so, open the move where it belongs, and play the missing one on the board there.`;
  }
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
