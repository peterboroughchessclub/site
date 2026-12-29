import { useEffect, useState } from 'react';
import { Button } from '../components/Button';
import { Notice } from '../components/Notice';
import { onNewVersion } from '../services/offline';
import styles from './AppLayout.module.css';

/** The browser keeps the version it has until all its pages are closed, which can take weeks on a phone. */
export function NewVersion() {
  const [start, setStart] = useState<(() => void) | null>(null);
  useEffect(() => onNewVersion((use) => setStart(() => use)), []);
  if (!start) return null;
  return (
    <div className={styles.newVersion}>
      <Notice>
        A new version of this app is ready. Your games stay.
        <Button variant="primary" onClick={start}>
          Reload
        </Button>
      </Notice>
    </div>
  );
}
