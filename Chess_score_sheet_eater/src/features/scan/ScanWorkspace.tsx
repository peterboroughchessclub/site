import { useCallback, useEffect, useReducer, useRef, useState, type ReactNode } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { clearPhoto, findPhoto } from '../../app/given-photo';
import { newId, useLibrary } from '../../app/library-context';
import { useSession, useSessionDispatch } from '../../app/session-context';
import { Button } from '../../components/Button';
import { Notice } from '../../components/Notice';
import { applyMove, createGame, detailsOf, fenAtPly, gameFromMoves, playersOf, type PlayedMove } from '../../core/chess/game';
import { listDetails } from '../../core/chess/game-details';
import { givenGame } from '../../core/chess/given-game';
import { doubtfulMoves } from '../../core/reconstruction/doubts';
import type { FoundGame } from '../../services/reconstruction/messages';
import { canSend, sentSheets } from '../../services/shared-sheets';
import type { Decisions, SavedScan } from '../../services/storage';
import { BoardPage } from '../chessboard/BoardPage';
import { useNameReading } from '../players/useNameReading';
import { SendView } from '../verified/SendView';
import { PhotoButtons } from './PhotoButtons';
import { PhotoView } from './PhotoView';
import { ScanBoard } from './ScanBoard';
import { ScanSteps } from './ScanSteps';
import styles from './ScanWorkspace.module.css';
import { useGameReading, type News } from './useGameReading';
import { useSheets, type Sheet } from './useSheets';

/**
 * From this conflict two sheets are taken for different games. In measurements, sheets of
 * one game stayed below 0.3, and sheets of different games were above 7.
 */
const DIFFERENT_GAMES = 2;
const UNDECIDED: Decisions = { delivered: false, known: [], notations: [null], ends: [null] };

/** The address of a screen may end with a slash, depending on the host. */
const useView = () => useLocation().pathname.replace(/\/$/, '');

/**
 * The photo, the board and the sending, for the game that is open. They are one component, so that going from one to
 * another loses nothing, and reading goes on meanwhile. A game without a photo has only its board.
 */
export function ScanWorkspace() {
  const view = useView();
  const { store, games, save, remove } = useLibrary();
  const { id, game, ply, keep } = useSession();
  const dispatch = useSessionDispatch();
  const [loaded, setLoaded] = useState<{ id: string; scan: SavedScan | null } | null>(null);
  /** A photo that was just chosen. It is saved once it turns out to be a picture. */
  const [fresh, setFresh] = useState<{ id: string; photo: Blob; round: number } | null>(null);

  /** The game for which the camera is to open by itself. */
  const [filmFor, setFilmFor] = useState<string | null>(null);
  const noteFilming = useCallback(() => setFilmFor(null), []);
  const { hash } = useLocation();
  const navigate = useNavigate();
  useEffect(() => {
    const given = givenGame(hash);
    if (!given) return;
    let left = false;
    const start = (photo: Blob | null) => {
      if (left) return;
      const gameId = newId();
      dispatch({ type: 'gameOpened', id: gameId, keep: photo !== null, game: { ...createGame(given.tags), result: given.result } });
      if (photo) setFresh({ id: gameId, photo, round: 1 });
      if (given.photo === 'camera') setFilmFor(gameId);
      // Without the names in the address, so that going back does not start the game again.
      void navigate('/scan', { replace: true });
      if (photo) clearPhoto().catch(() => undefined);
    };
    if (given.photo === 'ready') findPhoto().then(start, () => start(null));
    else start(null);
    return () => {
      left = true;
    };
  }, [hash, dispatch, navigate]);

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
  // What was never saved has no photo either.
  const isLoading = !isFresh && keep && loaded?.id !== id;
  if (!isFresh && !saved) {
    if (view === '/board') return <BoardPage />;
    if (isLoading) return null;
    if (view === '/send') return <Navigate to="/scan" replace />;
    const isGiven = game.moves.length === 0 && (game.tags['White'] ?? game.tags['Black']) !== undefined;
    return (
      <div className={styles.page}>
        <Intro>
          <PhotoButtons key={id} label="Score sheet photo" variant="primary" disabled={false} startsFilming={filmFor === id} onFilming={noteFilming} onPhoto={begin} />
        </Intro>
        {isGiven && (
          <Notice>
            <span><strong>{playersOf(game)}</strong><br />{listDetails(detailsOf(game))}</span>
            <Button onClick={openEmpty}>Scan another game</Button>
          </Notice>
        )}
        <ScanSteps
          begun={false}
          photo={{ note: 'Take or choose one', done: false }}
          check={{ note: 'The app asks when unsure', done: false }}
          send={{ note: 'Helps it read better', done: false }}
        />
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
        <h1>Scan a score sheet</h1>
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
      the board by themselves, beside your handwriting.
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
  const view = useView();
  const session = useSession();
  const { game, doubts, isCut, replaced } = session;
  const dispatch = useSessionDispatch();
  const navigate = useNavigate();
  const [decisions, setDecisions] = useState(saved?.decisions ?? UNDECIDED);
  const [chosen, setShown] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const { sheets, busy, error, add, remove, adjust, chooseForm } = useSheets(
    saved?.sheets ?? (first ? [{ photo: first, grid: null }] : []),
  );
  const shown = Math.min(chosen, sheets.length - 1);
  // The other player's sheet should have the same names.
  const names = useNameReading(sheets[0]?.photo, sheets[0]?.reading.names ?? null);
  /** Set once the user works on the grid: being taken to the board would be in the way. */
  const [isAtWork, setIsAtWork] = useState(false);
  /** The move being checked, counted from 0. */
  const [checking, setChecking] = useState<number | null>(null);
  /** Whether to go on to the next move in doubt after a correction. */
  const goOn = useRef(false);
  /** What a change on the board replaced here, in case it is undone. */
  const [before, setBefore] = useState<{ decisions: Decisions; found: FoundGame } | null>(null);
  /** As it is by the time the reading is done. */
  const now = useRef({ view, isAtWork });
  useEffect(() => {
    now.current = { view, isAtWork };
  });
  const [, showSent] = useReducer((count: number) => count + 1, 0);

  const isWritten = sheets.some(({ reading }) => reading.cells.some((cell) => cell.written));
  const isReady = !busy && isWritten && sheets.every(({ reading }) => reading.detected);
  const reading = useGameReading(
    sheets.map(({ reading }) => reading.cells),
    {
      // While the cells change, no key: that ends a search, which could otherwise pass for the new one.
      key: isReady ? sheets.map(({ id }) => id).join() : '',
      ready: isReady,
      saved: saved?.found ?? null,
      onBoard: game.moves.map(({ san }) => san),
      isCut,
      decisions,
      onDecide: setDecisions,
      onFound: deliver,
    },
  );
  const { found, progress } = reading;
  const isMismatch = found !== null && found.conflict > DIFFERENT_GAMES;

  useEffect(() => {
    // Without sheets, the photos are still being opened, or could not be.
    if (sheets.length === 0) return;
    onSave({
      gameId,
      decisions,
      sheets: sheets.map(({ photo, grid }) => ({ photo, grid })),
      // So that opening the game again need not read it again.
      ...(found && !progress && decisions.delivered ? { found } : {}),
    });
    // `onSave` only passes this on; a new version of it is no reason to save again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameId, decisions, sheets, found, progress]);

  /** Puts the game on the board, and goes to the first move in doubt. */
  function deliver(result: FoundGame, used: Decisions, news: News) {
    if (result.moves.length === 0 || result.conflict > DIFFERENT_GAMES) return;
    // Someone may have played on beyond what is on the sheet.
    const isBeyond = result.moves.length < used.known.length;
    const left = isBeyond ? [] : doubtfulMoves(result.moves, used.known.length);
    const next = gameFromMoves(isBeyond ? used.known : result.moves.map(({ san }) => san));
    if (news === 'checked') dispatch({ type: 'scanChecked', doubts: left });
    else if (news === 'corrected') dispatch({ type: 'restRead', game: next, doubts: left });
    else dispatch({ type: 'scanRead', id: gameId, game: next, doubts: left });
    // After the moves, so that a phone does not hold two models in its memory at once.
    names.readOnce();
    // After a change of the grid it is a new reading, unless some of its moves were given.
    const isFirst = !used.first || (!used.delivered && used.known.length === 0);
    const history = isFirst ? { first: result.moves.map(({ san }) => san), corrected: [] } : {};
    setDecisions({ ...used, ...history, delivered: true });

    if (news === 'checked') return;
    if (news === 'read' || goOn.current) check(left[0] ?? null);
    goOn.current = false;
    if (news === 'read' && now.current.view === '/scan' && !now.current.isAtWork) void navigate('/board');
  }

  /** Shows the position before this move. */
  function check(ply: number | null) {
    setChecking(ply);
    if (ply !== null) dispatch({ type: 'wentToPly', ply });
  }

  function confirm(ply: number, shouldGoOn: boolean) {
    reading.confirm(ply);
    if (shouldGoOn) check(doubts.find((other) => other > ply) ?? null);
  }

  /** Plays a move before which everything is right. If it is a new one, the moves after it are read again. */
  function play(ply: number, move: PlayedMove, shouldGoOn: boolean) {
    const next = game.moves[ply];
    if (session.ply !== ply) dispatch({ type: 'wentToPly', ply });
    dispatch({ type: 'movePlayed', move });
    if (next?.san === move.san || (!next && !isCut)) return;
    setChecking(null);
    // During a search, what was found and what was decided do not belong together.
    setBefore(found && !progress && !isCut ? { decisions, found } : null);
    // Otherwise the moves are read once the photos are open.
    if (!isReady || !decisions.delivered) return;
    goOn.current = shouldGoOn;
    reading.correct(ply, move.san);
  }

  function correct(ply: number, san: string, shouldGoOn: boolean) {
    const move = applyMove(fenAtPly(game, ply), san);
    if (move) play(ply, move, shouldGoOn);
  }

  function handleMove(move: PlayedMove) {
    const { ply } = session;
    const isChecking = checking === ply && isReady && !progress && decisions.delivered;
    if (isChecking && game.moves[ply]?.san === move.san) confirm(ply, true);
    else play(ply, move, isChecking);
  }

  function undo() {
    dispatch({ type: 'replacementUndone' });
    if (before) reading.restore(before);
    setBefore(null);
    setChecking(replaced?.ply ?? null);
  }

  /** The cells of one sheet are about to change, but the confirmed moves stay right. */
  function handleGridChange(index: number, isOtherForm: boolean) {
    setIsAtWork(true);
    setChecking(null);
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
    setChecking(null);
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
    setChecking(null);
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

  const { delivered } = decisions;
  const isSent = sentSheets().some((own) => own.gameId === gameId);
  const steps = (
    <>
      <ScanSteps
        begun={sheets.length > 0 || saved !== null}
        photo={{ note: delivered ? 'Read' : error ? 'Not opened' : busy || progress ? 'Reading' : 'Look at the grid', done: delivered }}
        check={{
          note: !delivered ? 'After reading' : doubts.length > 0 ? `${doubts.length} left` : 'All checked',
          done: delivered && doubts.length === 0 && !progress,
        }}
        send={{ note: isSent ? 'Shared, thank you' : canSend ? 'Shares the sheet' : 'As a file', done: isSent }}
      />
      {(game.tags['White'] ?? game.tags['Black']) !== undefined && (
        <p className={styles.hint}>{[playersOf(game), listDetails(detailsOf(game))].filter(Boolean).join(', ')}</p>
      )}
    </>
  );
  /** The photos could not be opened, or not yet. */
  const waiting = error ? (
    <Notice tone="error">{error}</Notice>
  ) : busy && sheets.length === 0 ? (
    <Notice>
      {saved ? 'Opening the photo of this game.' : 'Finding the moves. The first photo takes a little longer.'}
    </Notice>
  ) : null;

  if (view === '/board') {
    return (
      <ScanBoard
        steps={steps}
        waiting={waiting}
        sheets={sheets.map((own) => own.reading.cells)}
        isDetected={sheets.every((own) => own.reading.detected)}
        ready={isReady}
        reading={reading}
        mismatch={isMismatch}
        decisions={decisions}
        nameImages={sheets[0]?.reading.names ?? null}
        isSent={isSent}
        checking={checking}
        onCheck={check}
        onConfirm={confirm}
        onCorrect={correct}
        onCastle={reading.castle}
        onEnd={reading.endBefore}
        onMove={handleMove}
        // Without a reading there is nothing here that would have to go back as well.
        onUndo={before || !decisions.delivered ? undo : null}
      />
    );
  }
  if (view === '/send') {
    return (
      <div className={styles.page}>
        {steps}
        {waiting}
        {sheets.length > 0 && !busy && (
          <SendView
            gameId={gameId}
            sheets={sheets}
            shown={shown}
            onShow={setShown}
            found={delivered && !progress && !isMismatch && found?.moves.length ? found : null}
            decisions={decisions}
            isReading={progress !== null}
            nameStatus={names.status}
            onReadNames={names.read}
            isSent={isSent}
            onSentChange={showSent}
            onNew={onNew}
          />
        )}
      </div>
    );
  }
  return (
    <div className={styles.page}>
      <Intro>
        {sheets.length > 0 ? (
          // A game on the board is saved, so there is nothing to lose.
          <Button onClick={() => (delivered ? onNew() : setLeaving(true))}>New scan</Button>
        ) : (
          <PhotoButtons label="Score sheet photo" variant="primary" disabled={busy} onPhoto={onPhoto} />
        )}
      </Intro>
      {steps}
      {leaving && (
        <Notice>
          These photos have not become a game yet.
          <Button onClick={onDiscard}>Remove them</Button>
          <Button onClick={() => setLeaving(false)}>Keep them</Button>
        </Notice>
      )}
      {waiting}
      {sheets.length === 0 && !busy && <Tips />}
      <PhotoView
        sheets={sheets}
        shown={shown}
        busy={busy}
        reading={reading}
        doubts={doubts.length}
        moves={isMismatch ? 0 : (found?.moves.length ?? 0)}
        onShow={setShown}
        onStart={() => setIsAtWork(true)}
        onAdjust={(sheet, form, corners, isOtherForm) => {
          handleGridChange(shown, isOtherForm);
          adjust(sheet, form, corners);
        }}
        onFind={(sheet, form) => {
          handleGridChange(shown, true);
          chooseForm(sheet, form);
        }}
        onSecond={handleSecond}
        onRemove={(sheet) => handleRemove(sheet, shown)}
      />
    </div>
  );
}
