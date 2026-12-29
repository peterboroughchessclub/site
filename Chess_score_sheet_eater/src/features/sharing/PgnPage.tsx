import styles from './PgnPage.module.css';
import { PgnExport } from './PgnExport';
import { PgnImport } from './PgnImport';

export function PgnPage() {
  return (
    <div className={styles.page}>
      <h1>Import and export</h1>
      <div className={styles.columns}>
        <PgnImport />
        <PgnExport />
      </div>
    </div>
  );
}
