import { useEffect, useState } from 'react';
import { Button } from '../../components/Button';
import { downloadFiles, missingFiles } from '../../services/offline';
import styles from './HomePage.module.css';

type Status =
  | { readonly kind: 'unknown' | 'ready' }
  | { readonly kind: 'missing'; readonly size: number; readonly failed?: boolean }
  | { readonly kind: 'downloading'; readonly size: number; readonly done: number };

const sizeOf = (files: readonly { readonly size: number }[]) =>
  files.reduce((sum, file) => sum + file.size, 0);

/** Offers to download the scanner and the engine now, rather than when they are first used. */
export function OfflineSection() {
  const [status, setStatus] = useState<Status>({ kind: 'unknown' });

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    let left = false;
    void missingFiles().then((files) => {
      if (left) return;
      setStatus(files.length === 0 ? { kind: 'ready' } : { kind: 'missing', size: sizeOf(files) });
    });
    return () => {
      left = true;
    };
  }, []);

  async function handleDownload() {
    const files = await missingFiles();
    const size = sizeOf(files);
    setStatus({ kind: 'downloading', size, done: 0 });
    try {
      await downloadFiles(files, (done) => setStatus({ kind: 'downloading', size, done }));
      const left = sizeOf(await missingFiles());
      setStatus(left === 0 ? { kind: 'ready' } : { kind: 'missing', size: left, failed: true });
    } catch (error) {
      console.error('Downloading for offline use failed:', error);
      setStatus({ kind: 'missing', size: sizeOf(await missingFiles()), failed: true });
    }
  }

  // Also while developing, when there is no service worker.
  if (status.kind === 'unknown') return null;
  return (
    <section>
      <h2>Without a connection</h2>
      <div className={styles.offline}>
        {status.kind === 'ready' && <p>Everything is on this device, so the whole app works offline.</p>}
        {status.kind === 'missing' && (
          <>
            <p>
              {status.failed
                ? 'The download did not finish. Check your connection and free space.'
                : `Your games and the board work offline. Scanning and analysis need ${megabytes(status.size)} more.`}
            </p>
            <Button onClick={() => void handleDownload()}>
              {status.failed ? 'Try again' : 'Download now'}
            </Button>
          </>
        )}
        {status.kind === 'downloading' && (
          <label>
            Downloading {megabytes(status.size)}{' '}
            <progress value={status.done} max={status.size} />
          </label>
        )}
      </div>
    </section>
  );
}

function megabytes(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}
