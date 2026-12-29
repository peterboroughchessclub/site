import { useMemo, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { Button } from '../../components/Button';
import { GrayCanvas } from '../../components/GrayCanvas';
import { Notice } from '../../components/Notice';
import { gameFromMoves } from '../../core/chess/game';
import type { Notation } from '../../core/recognition/notation';
import type { CastlingSan } from '../../core/recognition/reading';
import { doubtfulMoves, isSure } from '../../core/reconstruction/doubts';
import type { ReconstructedMove } from '../../core/reconstruction/reconstruct';
import type { FoundGame } from '../../services/reconstruction/messages';
import type { MoveCell } from '../../services/scoresheet/pipeline';
import { AiCheck } from './AiCheck';
import styles from './GameReview.module.css';
import { MoveCheck } from './MoveCheck';

/** With fewer sure moves than this, the reading as a whole deserves a warning. */
const USABLE = 0.6;

interface GameReviewProps {
  sheets: readonly (readonly MoveCell[])[];
  found: FoundGame;
  /** How many moves, from the first, the user has confirmed. */
  known: number;
  /** Whether the user has said where the game ends. */
  ended: boolean;
  busy: boolean;
  /** Castling that the user pointed out, but that fits no likely game. */
  ignored: readonly string[];
  /** Whether the two sheets seem to be of different games. */
  mismatch: boolean;
  onConfirm: (ply: number) => void;
  onCorrect: (ply: number, san: string) => void;
  /** The cell says castling, though that is not possible after the moves found so far. */
  onCastle: (ply: number, san: CastlingSan) => void;
  /** There was no such move: the game was over. */
  onEnd: (ply: number) => void;
  onRestoreEnd: () => void;
  onNotation: (sheet: number, notation: Notation) => void;
  /** Shown once no move is in doubt. */
  whenSure: ReactNode;
}

export function GameReview(props: GameReviewProps) {
  const { sheets, found, known, ended, busy } = props;
  const { moves, unused } = found;
  const navigate = useNavigate();
  const doubtful = doubtfulMoves(moves, known);
  // Whoever comes here from the board to check moves starts at the first of them.
  const { state } = useLocation() as { state: { check?: boolean } | null };
  const [selected, setSelected] = useState(state?.check ? (doubtful[0] ?? null) : null);
  const game = useMemo(() => gameFromMoves(moves.map(({ san }) => san)), [moves]);

  const firstDoubt = doubtful[0] ?? moves.length;
  const sureShare = 1 - doubtful.length / Math.max(1, moves.length);
  const nextAfter = (ply: number) => doubtful.find((candidate) => candidate > ply) ?? null;

  /** A probability assumes that all earlier moves are right, so after a doubt it says little. */
  function status(ply: number, move: ReconstructedMove): string {
    if (ply < known) return 'Checked';
    if (ply > firstDoubt && !doubtful.includes(ply)) return 'Provisional';
    // A high percentage beside a marked move would look like a contradiction.
    if (isSure(move) && !move.matchesInk) return 'Ink unclear';
    return `${Math.round(move.probability * 100)}%`;
  }

  /** The handwriting for a move, from each sheet that has it. */
  const cropsOf = (move: ReconstructedMove) =>
    move.cells.flatMap((cell, sheet) => {
      const image = cell === null ? undefined : sheets[sheet]?.[cell]?.image;
      return image ? [{ image, sheet }] : [];
    });

  const cell = (ply: number) => {
    const move = moves[ply];
    if (!move) return <td />;
    const crops = cropsOf(move);
    const doubt = doubtful.includes(ply);
    return (
      <td>
        <button
          type="button"
          className={`${styles.move} ${doubt ? styles.doubt : ''}`}
          aria-expanded={selected === ply}
          disabled={busy}
          onClick={() => setSelected(selected === ply ? null : ply)}
        >
          {crops.map(({ image, sheet }) => (
            <GrayCanvas key={sheet} image={image} label="" className={styles.crop} />
          ))}
          {crops.length === 0 && <span className={styles.absent}>Not on the sheet</span>}
          <span className={styles.label}>
            <strong>{move.san}</strong>{' '}
            <span>{status(ply, move)}</span>
          </span>
        </button>
      </td>
    );
  };

  const rows = Array.from({ length: Math.ceil(moves.length / 2) }, (_, index) => index);
  return (
    <div className={styles.review} aria-busy={busy}>
      {sureShare < USABLE && known === 0 && (
        <Notice>
          Much of this sheet could not be read, so many of these moves are guesses. Check them from
          the first one: each correction also improves the moves after it.
        </Notice>
      )}
      {props.ignored.length > 0 && !busy && (
        <Notice>
          No likely game has {props.ignored.join(' and ')}. Several earlier moves may be misread, so check those
          first.
        </Notice>
      )}
      {props.mismatch && (
        <Notice tone="error">
          These two sheets do not seem to be from the same game, so they were not put on the board.
          Check that you added the right photo.
        </Notice>
      )}
      <div className={styles.bar}>
        <p>
          {doubtful.length === 0
            ? 'Every move looks right.'
            : `${doubtful.length} of ${moves.length} moves to check. The rest may change as you go.`}
        </p>
        {found.notations.map((notation, sheet) => (
          <label key={sheet}>
            {sheets.length > 1 ? `Notation ${sheet + 1}` : 'Notation'}
            <select
              value={notation}
              disabled={busy}
              onChange={(event) => props.onNotation(sheet, event.target.value as Notation)}
            >
              <option value="algebraic">Algebraic (Nf3)</option>
              <option value="descriptive">Descriptive (N-KB3)</option>
            </select>
          </label>
        ))}
      </div>
      <div className={styles.actions}>
        <Button
          variant={doubtful.length > 0 ? 'primary' : 'plain'}
          disabled={busy || doubtful.length === 0}
          onClick={() => setSelected(nextAfter(-1))}
        >
          Check next move
        </Button>
        <Button
          variant={doubtful.length === 0 ? 'primary' : 'plain'}
          disabled={busy || moves.length === 0 || props.mismatch}
          onClick={() => void navigate('/board')}
        >
          Go to the board
        </Button>
      </div>

      {moves.length > 0 && !props.mismatch && (
        <AiCheck
          sheets={sheets}
          found={found}
          game={game}
          doubtful={doubtful}
          known={known}
          busy={busy}
          onConfirm={props.onConfirm}
          onCorrect={props.onCorrect}
        />
      )}

      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">No.</th>
            <th scope="col">White</th>
            <th scope="col">Black</th>
          </tr>
        </thead>
        {rows.map((row) => {
          const open = selected !== null && Math.floor(selected / 2) === row ? selected : null;
          const move = open === null ? undefined : moves[open];
          return (
            <tbody key={row}>
              <tr>
                <th scope="row">{row + 1}</th>
                {cell(row * 2)}
                {cell(row * 2 + 1)}
              </tr>
              {open !== null && move && !busy && (
                <tr>
                  <td colSpan={3}>
                    <MoveCheck
                      key={open}
                      game={game}
                      ply={open}
                      move={move}
                      crops={cropsOf(move)}
                      sheetCount={sheets.length}
                      onConfirm={() => {
                        props.onConfirm(open);
                        setSelected(nextAfter(open));
                      }}
                      onCorrect={(san) => {
                        props.onCorrect(open, san);
                        setSelected(null);
                      }}
                      onCastle={(san) => {
                        props.onCastle(open, san);
                        setSelected(null);
                      }}
                      onEnd={() => {
                        props.onEnd(open);
                        setSelected(null);
                      }}
                    />
                  </td>
                </tr>
              )}
            </tbody>
          );
        })}
      </table>

      {doubtful.length === 0 && moves.length > 0 && !props.mismatch && !busy && props.whenSure}

      {ended && (
        <Notice>
          You ended the game here.
          <Button disabled={busy} onClick={props.onRestoreEnd}>
            Bring back the later cells
          </Button>
        </Notice>
      )}

      {unused.length > 0 && (
        <section>
          <h3 className={styles.unusedTitle}>Cells left out</h3>
          <p className={styles.hint}>These seem to hold a repeated move, a note or the result.</p>
          <div className={styles.unused}>
            {unused.map(({ sheet, cell: index }) => {
              const left = sheets[sheet]?.[index];
              return (
                left && (
                  <figure key={`${sheet} ${index}`}>
                    <GrayCanvas image={left.image} label="" className={styles.crop} />
                    <figcaption>
                      {left.number} {left.side}
                      {sheets.length > 1 && `, sheet ${sheet + 1}`}
                    </figcaption>
                  </figure>
                )
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
