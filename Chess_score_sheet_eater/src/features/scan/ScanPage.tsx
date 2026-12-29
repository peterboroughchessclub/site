import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { newId, useLibrary } from '../../app/library-context';
import { useSession, useSessionDispatch } from '../../app/session-context';
import { Button } from '../../components/Button';
import { GrayCanvas } from '../../components/GrayCanvas';
import { Notice } from '../../components/Notice';
import { createGame, gameFromMoves, playersOf } from '../../core/chess/game';
import { doubtfulMoves } from '../../core/reconstruction/doubts';
import { formOf, moveRange, type Form } from '../../core/scoresheet/layout';
import type { FoundGame } from '../../services/reconstruction/messages';
import type { SheetReading, SheetSteps } from '../../services/scoresheet/pipeline';
import type { Decisions, SavedScan } from '../../services/storage';
import { VerifiedSheet } from '../verified/VerifiedSheet';
import { PlayersSection } from '../players/PlayersSection';
import { useNameReading } from '../players/useNameReading';
import { GridOverlay } from './GridOverlay';
import { MovesSection } from './MovesSection';
import { PhotoButtons } from './PhotoButtons';
import styles from './ScanPage.module.css';
import { useSheets, type Sheet } from './useSheets';

/** Below this share of visible crossings, the grid deserves a second look. */
const GOOD_FIT = 0.7;
/** One for each player. */
const MOST_SHEETS = 2;
const UNDECIDED: Decisions = { delivered: false, known: [], notations: [null], ends: [null] };

/** Always about the game that is on the board, so that the two screens never disagree. */
export function ScanPage() {
  const { store, games, save, remove } = useLibrary();
  const { id, game, ply } = useSession();
  const dispatch = useSessionDispatch();
  const [loaded, setLoaded] = useState<{ id: string; scan: SavedScan | null } | null>(null);
  /** A photo that was just chosen. It is saved once it turns out to be a picture. */
  const [fresh, setFresh] = useState<{ id: string; photo: Blob; round: number } | null>(null);

  useEffect(() => {
    let left = false;
    store
      .scan(id)
      .catch((error: unknown) => {
        console.error('The photo of this game could not be loaded:', error);
        return null;
      })
      .then((scan) => {
        if (!left) setLoaded({ id, scan });
      });
    return () => {
      left = true;
    };
  }, [store, id]);

  function begin(photo: Blob) {
    // A game that has moves already keeps them, and the photo becomes another game.
    const own = game.moves.length === 0;
    const gameId = own ? id : newId();
    dispatch({ type: 'gameOpened', id: gameId, keep: true, game: own ? game : createGame() });
    setFresh({ id: gameId, photo, round: (fresh?.round ?? 0) + 1 });
  }

  function openEmpty() {
    dispatch({ type: 'gameOpened', id: newId(), keep: false, game: createGame() });
  }

  const report = (error: unknown) => console.error('Saving the scan failed:', error);
  const saved = loaded?.id === id ? loaded.scan : null;
  const isFresh = fresh?.id === id;
  if (!isFresh && loaded?.id !== id) return null;
  if (!isFresh && !saved) {
    return (
      <div className={styles.page}>
        <Intro>
          <PhotoButtons label="Scoresheet photo" variant="primary" disabled={false} onPhoto={begin} />
        </Intro>
        {game.moves.length > 0 && (
          <Notice>
            {playersOf(game)}, the game on the board, has no photo. Choosing one here starts a new
            game.
          </Notice>
        )}
        <Tips />
      </div>
    );
  }
  return (
    <Scan
      key={`${id} ${isFresh ? fresh.round : 0}`}
      gameId={id}
      saved={isFresh ? null : saved}
      first={isFresh ? fresh.photo : null}
      onPhoto={begin}
      onSave={(scan) => {
        // Saved with its photo even before it has moves, so that it can be found again.
        if (!games.some((own) => own.id === id)) save({ id, game, ply });
        store.saveScan(scan).catch(report);
      }}
      onNew={openEmpty}
      onDiscard={() => {
        store.deleteScan(id).catch(report);
        // Without its photo, a game that was never read is nothing.
        if (game.moves.length === 0) remove(id);
        openEmpty();
      }}
    />
  );
}

function Intro({ children }: { children: ReactNode }) {
  return (
    <div className={styles.intro}>
      <div>
        <h1>Scan a scoresheet</h1>
        <p className={styles.hint}>Photos stay on this device unless you choose to share them.</p>
      </div>
      {children}
    </div>
  );
}

function Tips() {
  return (
    <p className={styles.tips}>
      Works with most printed forms that have lines between the moves. Hold the phone directly above the
      sheet, with every block in the picture. Shadows and a slight tilt are fine. The moves then appear on
      the board by themselves.
    </p>
  );
}

interface ScanProps {
  gameId: string;
  /** What was saved, or else the first photo. */
  saved: SavedScan | null;
  first: Blob | null;
  /** Called with another first photo, after one that could not be opened. */
  onPhoto: (photo: Blob) => void;
  onSave: (scan: SavedScan) => void;
  onNew: () => void;
  onDiscard: () => void;
}

function Scan({ gameId, saved, first, onPhoto, onSave, onNew, onDiscard }: ScanProps) {
  const [decisions, setDecisions] = useState(saved?.decisions ?? UNDECIDED);
  const [chosen, setShown] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const { sheets, busy, error, add, remove, adjust, chooseForm } = useSheets(
    saved?.sheets ?? (first ? [{ photo: first, grid: null }] : []),
  );
  const { state } = useLocation() as { state: { share?: boolean } | null };
  /** Whether the form for sending a sheet is open, and whether someone came here for it. */
  const [sharing, setSharing] = useState(state?.share === true);
  const arrivingRef = useRef(sharing);
  const shown = Math.min(chosen, sheets.length - 1);
  const sheet = sheets[shown];
  const dispatch = useSessionDispatch();
  const navigate = useNavigate();
  // The other player's sheet should have the same names.
  const names = useNameReading(sheets[0]?.photo, sheets[0]?.reading.names ?? null);
  /** Set once the user works on something else here: being taken to a move or the board would be in the way. */
  const [isAtWork, setIsAtWork] = useState(sharing);

  useEffect(() => {
    // Without sheets, the photos are still being opened, or could not be.
    if (sheets.length === 0) return;
    onSave({ gameId, decisions, sheets: sheets.map(({ photo, grid }) => ({ photo, grid })) });
    // `onSave` only passes this on; a new version of it is no reason to save again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameId, decisions, sheets]);

  /**
   * Puts the game on the board, and saves it. Moves in doubt are checked here first. Without any, or once the last one
   * has been checked, the board comes by itself.
   */
  function deliver(found: FoundGame, used: Decisions) {
    const doubts = doubtfulMoves(found.moves, used.known.length);
    dispatch({
      type: 'scanRead',
      id: gameId,
      game: gameFromMoves(found.moves.map(({ san }) => san)),
      doubts,
    });
    // After the moves, so that a phone does not hold two models in its memory at once.
    names.readOnce();
    const next = { ...used, delivered: true };
    setDecisions(next);
    const isNews = !used.delivered || used.known !== decisions.known;
    if (doubts.length > 0 || isAtWork || !isNews) return;
    // Leaving this screen comes before its effects, so this cannot wait for the one above.
    onSave({ gameId, decisions: next, sheets: sheets.map(({ photo, grid }) => ({ photo, grid })) });
    void navigate('/board');
  }

  /** The cells of one sheet are about to change, but the confirmed moves stay right. */
  function handleGridChange(index: number, isOtherForm: boolean) {
    setIsAtWork(true);
    setDecisions((before) => ({
      ...before,
      delivered: false,
      notations: isOtherForm ? before.notations.with(index, null) : before.notations,
      ends: isOtherForm ? before.ends.with(index, null) : before.ends,
      castling: isOtherForm ? before.castling?.filter(({ sheet }) => sheet !== index) : before.castling,
    }));
  }

  function handleSecond(photo: File) {
    setIsAtWork(false);
    setDecisions({
      ...decisions,
      delivered: false,
      notations: [decisions.notations[0] ?? null, null],
      ends: [decisions.ends[0] ?? null, null],
    });
    add(photo);
    setShown(1);
  }

  function handleRemove(removed: Sheet, index: number) {
    setIsAtWork(true);
    setDecisions({
      ...decisions,
      delivered: false,
      notations: decisions.notations.toSpliced(index, 1),
      ends: decisions.ends.toSpliced(index, 1),
      castling: decisions.castling?.flatMap((own) =>
        own.sheet === index ? [] : [{ ...own, sheet: own.sheet > index ? own.sheet - 1 : own.sheet }],
      ),
    });
    remove(removed);
  }

  return (
    <div className={styles.page}>
      <Intro>
        {sheet ? (
          // A game on the board is saved, so there is nothing to lose.
          <Button onClick={() => (decisions.delivered ? onNew() : setLeaving(true))}>New scan</Button>
        ) : (
          <PhotoButtons label="Scoresheet photo" variant="primary" disabled={busy} onPhoto={onPhoto} />
        )}
      </Intro>

      {leaving && (
        <Notice>
          These photos have not become a game yet.
          <Button onClick={onDiscard}>Remove them</Button>
          <Button onClick={() => setLeaving(false)}>Keep them</Button>
        </Notice>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {busy && !sheet && (
        <Notice>
          {saved
            ? 'Opening the photo of this game.'
            : 'Finding the moves. The first photo takes a little longer.'}
        </Notice>
      )}
      {!sheet && !busy && <Tips />}

      {sheet && (
        <>
          <FitNotice reading={sheet.reading} />
          <div className={styles.columns} aria-busy={busy}>
            <section>
              <h2>{sheets.length > 1 ? 'Photos' : 'Photo'}</h2>
              {sheets.length > 1 && (
                <div className={styles.sheetBar}>
                  {sheets.map((_, index) => (
                    <Button
                      key={index}
                      aria-pressed={index === shown}
                      onClick={() => setShown(index)}
                    >
                      Sheet {index + 1}
                    </Button>
                  ))}
                  <Button disabled={busy} onClick={() => handleRemove(sheet, shown)}>
                    Remove this sheet
                  </Button>
                </div>
              )}
              <GridOverlay
                // Only a new photo starts afresh; a moved corner keeps the handles in place.
                key={shown}
                photo={sheet.photo}
                form={sheet.reading.form}
                blocks={sheet.reading.blocks}
                startAdjusting={!sheet.reading.detected}
                onStart={() => setIsAtWork(true)}
                onAdjust={(form, corners) => {
                  handleGridChange(shown, hasOtherCells(sheet.reading.form, formOf(form)));
                  adjust(sheet, form, corners);
                }}
                onFind={(form) => {
                  handleGridChange(shown, true);
                  chooseForm(sheet, form);
                }}
              />
              {sheets.length < MOST_SHEETS && (
                <div className={styles.second}>
                  <h3>Got the other player's sheet too?</h3>
                  <p className={styles.hint}>
                    {busy
                      ? 'Finding the moves.'
                      : 'What is hard to read on one is often clear on the other.'}
                  </p>
                  <PhotoButtons
                    label="Photo of the other player's sheet"
                    disabled={busy}
                    onPhoto={handleSecond}
                  />
                </div>
              )}
            </section>
            <section>
              {sheets.every(({ reading }) => reading.detected) && (
                <PlayersSection
                  images={sheets[0]?.reading.names ?? null}
                  status={names.status}
                  onRead={names.read}
                />
              )}
              <h2>Moves</h2>
              {busy ? (
                // The cells are about to change. Taking the old ones away also ends their
                // search, which could otherwise pass for the new one.
                <Notice>Finding the moves again.</Notice>
              ) : (
                // A new key reads the moves again whenever the cells change.
                <MovesSection
                  key={sheets.map(({ id }) => id).join()}
                  sheets={sheets.map(({ reading }) => reading.cells)}
                  shown={shown}
                  ready={sheets.every(({ reading }) => reading.detected)}
                  startChecking={!isAtWork}
                  decisions={decisions}
                  onDecide={setDecisions}
                  onFound={deliver}
                  below={(found) => (
                    <VerifiedSheet
                      // Another photo, another sheet or another move makes it another record.
                      key={`${sheet.id} ${found?.moves.map(({ san }) => san).join(' ')}`}
                      gameId={gameId}
                      index={shown}
                      several={sheets.length > 1}
                      sheet={sheet}
                      found={found}
                      doubts={found ? doubtfulMoves(found.moves, decisions.known.length).length : 0}
                      open={sharing}
                      onOpen={(open) => {
                        setIsAtWork(true);
                        setSharing(open);
                      }}
                      arrivingRef={arrivingRef}
                    />
                  )}
                />
              )}
            </section>
          </div>
          <Steps key={sheet.id} steps={sheet.steps} />
        </>
      )}
    </div>
  );
}

/** The user's decisions name cells by their place, which means another cell once a block has more rows. */
function hasOtherCells(before: Form, after: Form): boolean {
  const rows = ({ blocks }: Form) => blocks.map((block) => block.rows).join();
  return rows(before) !== rows(after);
}

function FitNotice({ reading }: { reading: SheetReading }) {
  if (!reading.detected) {
    return (
      <Notice tone="error">
        No scoresheet grid was found. Set the number of blocks and rows below, then drag the corners of each
        block around its moves. If that is too much work, you can still send us the sheet at the end of this page.
      </Notice>
    );
  }
  const poor = reading.blocks.flatMap(({ found }, block) =>
    found < GOOD_FIT ? [moveRange(reading.form, block)] : [],
  );
  if (poor.length === 0) return null;
  return (
    <Notice>Check moves {poor.join(' and ')}. The grid there was hard to see, so use Adjust grid if it is off.</Notice>
  );
}

/** The pictures are large, so they are drawn only once someone wants to see them. */
function Steps({ steps }: { steps: SheetSteps }) {
  const [open, setOpen] = useState(false);
  const pictures = [
    { image: steps.evened, label: 'Even out the lighting' },
    { image: steps.ink, label: 'Keep whatever is darker than its surroundings' },
    { image: steps.lines, label: 'Keep long straight lines, then look for matching blocks side by side' },
  ];
  return (
    <details className={styles.steps} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>How the grid was found</summary>
      {open && (
        <div className={styles.stepList}>
          {pictures.map(({ image, label }, index) => (
            <figure key={label}>
              <GrayCanvas image={image} label={label} />
              <figcaption>
                {index + 1}. {label}
              </figcaption>
            </figure>
          ))}
        </div>
      )}
    </details>
  );
}
