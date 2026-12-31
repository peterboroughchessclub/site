import { NavLink } from 'react-router';
import { canSend } from '../../services/shared-sheets';
import styles from './ScanSteps.module.css';

interface StepState {
  /** A few words on how far it is. */
  readonly note: string;
  readonly done: boolean;
}

interface ScanStepsProps {
  photo: StepState;
  check: StepState;
  send: StepState;
  /** Before there is a photo, the later steps only say what will come. */
  begun: boolean;
}

/** From photo to sending: where you are, and what comes next. Each step is also a link. */
export function ScanSteps({ photo, check, send, begun }: ScanStepsProps) {
  const steps = [
    { to: '/scan', label: 'Photo', ...photo },
    { to: '/board', label: 'Check moves', ...check },
    { to: '/send', label: canSend ? 'Send' : 'Save', ...send },
  ];
  return (
    <nav aria-label="Steps">
      <ol className={styles.steps}>
        {steps.map(({ to, label, note, done }, index) => {
          const content = (
            <>
              <span className={`${styles.number} ${done ? styles.done : ''}`} aria-hidden="true">
                {done ? '✓' : index + 1}
              </span>
              <span className={styles.text}>
                <strong>{label}</strong> <span className={styles.note}>{note}</span>
              </span>
            </>
          );
          return (
            <li key={to} className={done ? styles.passed : undefined}>
              {begun || index === 0 ? (
                <NavLink to={to} className={styles.step ?? ''}>
                  {content}
                </NavLink>
              ) : (
                <span className={styles.step}>{content}</span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
