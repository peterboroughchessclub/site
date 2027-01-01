import { useState } from 'react';
import { useNavigate } from 'react-router';
import { newId, useLibrary } from '../../app/library-context';
import { useSession, useSessionDispatch } from '../../app/session-context';
import { Button } from '../../components/Button';
import { Notice } from '../../components/Notice';
import { createGame, detailsOf, fenAtPly, playersOf, type Game } from '../../core/chess/game';
import { listDetails } from '../../core/chess/game-details';
import { importPgn } from '../../core/chess/pgn';
import { SAMPLE_GAMES } from '../../core/chess/sample-games';
import type { SavedGame } from '../../services/storage';
import { GameCard } from './GameCard';
import styles from './HomePage.module.css';
import { OfflineSection } from './OfflineSection';

// Parsed once when the module loads, not on every render.
const samples = SAMPLE_GAMES.flatMap(({ id, name, pgn }) => {
  const result = importPgn(pgn);
  return result.ok ? [{ id, name, game: result.game }] : [];
});

/** Each card draws a whole board, so a long list would be slow to open. */
const FIRST_GAMES = 12;

export function HomePage() {
  const { id: currentId } = useSession();
  const { games, lasting, save, remove } = useLibrary();
  const dispatch = useSessionDispatch();
  const navigate = useNavigate();
  const [deleted, setDeleted] = useState<SavedGame | null>(null);
  const [showAll, setShowAll] = useState(false);

  function open(game: Game) {
    dispatch({ type: 'gameOpened', id: newId(), keep: false, game });
    void navigate('/board');
  }

  function openSaved({ id, game, ply, doubts = [], isCut = false, guesses = [] }: SavedGame) {
    dispatch({ type: 'gameOpened', id, keep: true, game, ply, doubts, isCut, guesses });
    void navigate('/board');
  }

  function handleDelete(saved: SavedGame) {
    remove(saved.id);
    setDeleted(saved);
    // Otherwise the board would still show it, and save it again.
    if (saved.id === currentId) {
      dispatch({ type: 'gameOpened', id: newId(), keep: false, game: createGame() });
    }
  }

  return (
    <div className={styles.page}>
      <div className={styles.intro}>
        <div className={styles.title}>
          <h1>Chess Score Sheet Reader</h1>
          <p>Take a photo of a score sheet, and get a game to play through, analyse and share.</p>
        </div>
        <div className={styles.actions}>
          <Button variant="primary" onClick={() => void navigate('/scan')}>
            Scan a sheet
          </Button>
          <Button onClick={() => open(createGame())}>New game</Button>
          <Button onClick={() => void navigate('/pgn')}>Import PGN</Button>
        </div>
      </div>

      {(games.length > 0 || deleted) && (
        <section>
          <h2>Your games</h2>
          {!lasting && (
            <div className={styles.notice}>
              <Notice tone="error">
                This browser cannot save games. They are lost when the page closes, so export the
                ones you want to keep.
              </Notice>
            </div>
          )}
          {deleted && (
            <div className={styles.notice}>
              <Notice>
                Deleted {playersOf(deleted.game)}.
                <Button
                  onClick={() => {
                    save(deleted);
                    setDeleted(null);
                  }}
                >
                  Undo
                </Button>
              </Notice>
            </div>
          )}
          <div className={styles.cards}>
            {games.slice(0, showAll ? undefined : FIRST_GAMES).map((saved) => (
              <GameCard
                key={saved.id}
                title={playersOf(saved.game)}
                detail={describe(saved)}
                fen={fenAtPly(saved.game, saved.ply)}
                onOpen={() => openSaved(saved)}
                onDelete={() => handleDelete(saved)}
              />
            ))}
          </div>
          {games.length > FIRST_GAMES && !showAll && (
            <Button className={styles.more} onClick={() => setShowAll(true)}>
              Show all {games.length} games
            </Button>
          )}
        </section>
      )}

      <section>
        <h2>Famous games</h2>
        <div className={styles.cards}>
          {samples.map((sample) => (
            <GameCard
              key={sample.id}
              title={sample.name}
              detail={`${playersOf(sample.game)}, ${sample.game.tags['Date']?.slice(0, 4)}`}
              fen={fenAtPly(sample.game, sample.game.moves.length)}
              onOpen={() => open(sample.game)}
            />
          ))}
        </div>
      </section>

      <OfflineSection />

      <p className={styles.credits}>
        This app and <a href="https://github.com/nmrugg/stockfish.js">Stockfish</a>, which analyses the positions, are free
        software under the <a href={`${import.meta.env.BASE_URL}engines/COPYING.txt`}>GPL-3.0</a>, without any warranty.{' '}
        <a href="https://github.com/peterboroughchessclub/site/tree/main/Chess_score_sheet_eater">Source of this app</a>.{' '}
        <a href={`${import.meta.env.BASE_URL}licences.txt`}>Other software in it</a>.
      </p>
    </div>
  );
}

function describe({ game, savedAt }: SavedGame): string {
  const count = Math.ceil(game.moves.length / 2);
  const saved = new Date(savedAt).toLocaleDateString(undefined, { dateStyle: 'medium' });
  // Only a game with a photo is saved without moves.
  if (count === 0) return `Photo not read yet, ${saved}`;
  const details = detailsOf(game);
  const moves = `${count} ${count === 1 ? 'move' : 'moves'}`;
  // When it was played says more than when it was saved.
  return [listDetails(details), moves, !details.date && saved].filter(Boolean).join(', ');
}
