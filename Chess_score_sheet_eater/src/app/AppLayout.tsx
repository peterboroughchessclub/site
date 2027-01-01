import { useLayoutEffect } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import { Icon, type IconName } from '../components/Icon';
import { NewVersion } from './NewVersion';
import styles from './AppLayout.module.css';

const SCREENS: readonly { to: string; label: string; icon: IconName }[] = [
  { to: '/', label: 'Games', icon: 'games' },
  { to: '/scan', label: 'Scan', icon: 'scan' },
  { to: '/board', label: 'Board', icon: 'board' },
  { to: '/pgn', label: 'PGN', icon: 'file' },
  { to: '/lab', label: 'Lab', icon: 'lab' },
];

export function AppLayout() {
  const { pathname } = useLocation();
  // The browser keeps the scroll position, which on another screen can be below everything.
  useLayoutEffect(() => {
    document.documentElement.scrollTop = 0;
  }, [pathname]);

  return (
    <div className={styles.shell}>
      <header className={styles.header}>
        <span className={styles.brand}>Chess Score Sheet Eater</span>
        <nav className={styles.nav} aria-label="Main">
          {SCREENS.map(({ to, label, icon }) => (
            // NavLink sets aria-current="page" on the active link; the CSS uses that.
            <NavLink key={to} to={to} end className={styles.link ?? ''}>
              <Icon name={icon} />
              {label}
            </NavLink>
          ))}
        </nav>
        {/* The website around this app, so not one of its own screens. */}
        <a href="/" className={styles.club}>Chess club website</a>
      </header>
      <main className={styles.main}>
        <NewVersion />
        <Outlet />
      </main>
    </div>
  );
}
