import { Button } from '../../components/Button';
import { GrayCanvas } from '../../components/GrayCanvas';
import type { Players } from '../../services/names/messages';
import { canReadNames } from '../../services/names/read-names';
import type { GrayImage } from '../../services/scoresheet/pipeline';
import { PlayerName } from './PlayerName';
import styles from './PlayersSection.module.css';
import type { NameStatus } from './useNameReading';

interface PlayersSectionProps {
  /** The handwriting, or null if this form's header is not known. */
  images: Players<GrayImage> | null;
  status: NameStatus;
  onRead: () => void;
}

/** Both names, each beside the handwriting it was read from. */
export function PlayersSection({ images, status, onRead }: PlayersSectionProps) {
  return (
    <section className={styles.section}>
      <h2>Players</h2>
      <p className={styles.status}>
        Type or correct the names here. They go on your board and in your PGN. They stay on this device unless you share them with the sheet.
      </p>
      <div className={styles.players}>
        {(['White', 'Black'] as const).map((color) => (
          <div key={color} className={styles.player}>
            {images && (
              <GrayCanvas
                image={color === 'White' ? images.white : images.black}
                label={`${color}'s name on the sheet`}
              />
            )}
            <PlayerName color={color} />
          </div>
        ))}
      </div>
      {images && canReadNames && (
        <p className={styles.status} role="status">
          {status === 'reading' && 'Reading the names. The first time, this takes a 64 MB download.'}
          {status === 'failed' && 'The names could not be read. Check your connection, or type them.'}
          {(status === 'waiting' || status === 'read' || status === 'failed') && (
            <Button onClick={onRead}>{status === 'waiting' ? 'Read the names' : 'Read them again'}</Button>
          )}
        </p>
      )}
      {!images && <p className={styles.status}>The names could not be found on this form.</p>}
    </section>
  );
}
