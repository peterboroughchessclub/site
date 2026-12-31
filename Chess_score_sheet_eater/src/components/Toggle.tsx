import type { ReactNode } from 'react';
import styles from './Toggle.module.css';

interface ToggleProps {
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
}

/** Shows or hides something. */
export function Toggle({ checked, disabled = false, onChange, children }: ToggleProps) {
  return (
    <label className={styles.toggle}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={({ target }) => onChange(target.checked)} />
      {children}
    </label>
  );
}
