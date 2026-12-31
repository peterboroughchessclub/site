import { useNavigate } from 'react-router';
import { useSession } from '../../app/session-context';
import { Button } from '../../components/Button';
import { Notice } from '../../components/Notice';
import { detailsOf, tagOf } from '../../core/chess/game';
import type { ReadingHistory } from '../../core/scoresheet/shared-sheet';
import type { FoundGame } from '../../services/reconstruction/messages';
import { canSend } from '../../services/shared-sheets';
import type { Decisions } from '../../services/storage';
import { PlayersSection } from '../players/PlayersSection';
import type { NameStatus } from '../players/useNameReading';
import { GameFields } from '../sharing/GameFields';
import { SheetBar } from '../scan/PhotoView';
import type { Sheet } from '../scan/useSheets';
import { VerifiedSheet } from './VerifiedSheet';
import styles from './VerifiedSheet.module.css';

interface SendViewProps {
  gameId: string;
  sheets: readonly Sheet[];
  shown: number;
  onShow: (index: number) => void;
  /** Null if no game was made of the sheets. */
  found: FoundGame | null;
  decisions: Decisions;
  /** Whether the moves are still being read, so that `found` may yet come. */
  isReading: boolean;
  isSent: boolean;
  nameStatus: NameStatus;
  onReadNames: () => void;
  /** Called after a sheet was sent or deleted. */
  onSentChange: () => void;
  onNew: () => void;
}

/** Null for a scan from before this was kept. */
function historyOf({ first, corrected = [], known }: Decisions): ReadingHistory | null {
  return first ? { first, corrected, checked: known.length } : null;
}

/** The last step: the names, and sharing the sheet. */
export function SendView(props: SendViewProps) {
  const { gameId, sheets, shown, found, isReading, isSent } = props;
  const { game, doubts } = useSession();
  const navigate = useNavigate();
  const sheet = sheets[shown];
  if (!sheet) return null;
  return (
    <div className={styles.page}>
      <h1>{canSend ? 'Send the sheet' : 'Save the sheet'}</h1>
      {isReading ? (
        <Notice>The moves are still being read. You can send the sheet after that.</Notice>
      ) : (
        <>
          {found && doubts.length > 0 && !isSent && (
            <Notice>
              {doubts.length} {doubts.length === 1 ? 'move still needs' : 'moves still need'} a check. A checked sheet helps
              most, but you can also send it as it is.
              <Button onClick={() => void navigate('/board')}>Check the moves first</Button>
            </Notice>
          )}
          <PlayersSection images={sheets[0]?.reading.names ?? null} status={props.nameStatus} onRead={props.onReadNames} />
          <section className={styles.section}>
            <h2>The game</h2>
            <p className={styles.hint}>
              Fill in what you know. It goes in your PGN and your list of games, and is shared with the sheet if you send it.
            </p>
            <div className={styles.fields}>
              <GameFields />
            </div>
          </section>
          <SheetBar count={sheets.length} shown={shown} onShow={props.onShow} />
          <VerifiedSheet
            key={sheet.id}
            gameId={gameId}
            index={shown}
            sheet={sheet}
            found={found}
            history={historyOf(props.decisions)}
            names={{ white: tagOf(game, 'White').trim(), black: tagOf(game, 'Black').trim() }}
            details={detailsOf(game)}
            doubts={doubts.length}
            onSentChange={props.onSentChange}
          />
          {(isSent || !canSend) && (
            <section className={styles.after}>
              <h2>What next?</h2>
              <div className={styles.actions}>
                <Button onClick={props.onNew}>Scan another sheet</Button>
                <Button onClick={() => void navigate('/pgn')}>Export the game as PGN</Button>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
