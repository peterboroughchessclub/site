import { useLayoutEffect } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import { Drawing } from '../components/Icon';
import { CLUB_MENU } from './club-menu';
import { NewVersion } from './NewVersion';
import styles from './AppLayout.module.css';

const SCREENS = [
  { to: '/', label: 'Games' },
  { to: '/scan', label: 'Scan' },
  { to: '/board', label: 'Board' },
  { to: '/pgn', label: 'PGN' },
  { to: '/lab', label: 'Lab' },
];

export function AppLayout() {
  const { pathname } = useLocation();
  // The browser keeps the scroll position, which on another screen can be below everything.
  useLayoutEffect(() => {
    document.documentElement.scrollTop = 0;
  }, [pathname]);

  return (
    <div className="shell">
      <header className="masthead">
        <a href="/" className="brand"><span aria-hidden="true">♟ </span>Peterborough Chess Club</a>
        {/* The website around this app, so no links of its own router. */}
        <nav className="tabs" aria-label="Club website">
          {Object.values(CLUB_MENU).map(({ label, address, icon }) => (
            <a key={label} href={address} aria-current={label === CLUB_MENU.reader.label ? 'true' : undefined}>
              <Drawing path={icon} />
              {label}
            </a>
          ))}
        </nav>
      </header>
      <nav className="subtabs" aria-label="Chess Score Sheet Reader">
        <div>
          {/* NavLink sets aria-current="page" on the active link; the CSS uses that. */}
          {SCREENS.map(({ to, label }) => <NavLink key={to} to={to} end>{label}</NavLink>)}
        </div>
      </nav>
      <main className={styles.main}>
        <NewVersion />
        <Outlet />
      </main>
      <footer>
        <p className="brand">Chess Score Sheet Reader</p>
        <p>Made for Peterborough Chess Club. <a href="/score-sheet-privacy/">Privacy</a></p>
      </footer>
    </div>
  );
}
