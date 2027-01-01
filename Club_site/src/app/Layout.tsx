import { useLayoutEffect, useRef } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { useSession } from './session';

interface Section {
  label: string;
  /** Drawn as in the score sheet reader. */
  icon: string;
  pages: [to: string, label: string][];
}

const SECTIONS: Section[] = [
  {
    label: 'Club',
    icon: 'M3 11l9-8 9 8M5 9.5V21h14V9.5M10 21v-6h4v6',
    pages: [['/', 'Info & contact'], ['/club/history/', 'History'], ['/club/trophies/', 'Trophies'], ['/club/tuition/', 'Tuition'], ['/club/gallery/', 'Gallery']],
  },
  { label: 'News', icon: 'M4 5h13v14H6a2 2 0 0 1-2-2zM17 9h3v8a2 2 0 0 1-2 2M7 9h7M7 12h7M7 15h4', pages: [['/news/', 'News']] },
  {
    label: 'League',
    icon: 'M7 4h10v5a5 5 0 0 1-10 0zM7 6H4v1a3 3 0 0 0 3 3M17 6h3v1a3 3 0 0 1-3 3M12 14v4M8 20h8',
    pages: [['/overview/', 'Overview'], ['/competitions/', 'Competitions'], ['/players/', 'Players'], ['/matches/', 'Matches']],
  },
];
/** Only for people who signed in. */
const MANAGE: Section = {
  label: 'Manage',
  icon: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4',
  pages: [['/manage/', 'Manage'], ['/manage/news/', 'News'], ['/manage/polls/', 'Polls'], ['/manage/pairing/', 'Pairing']],
};
const ACCOUNTS: [string, string] = ['/manage/accounts/', 'Accounts'];
const READER = { label: 'Score sheets', icon: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M8 9h8M8 12h8M8 15h5' };

/** The first page of a section may have the others below it. */
const isExact = (to: string) => to === '/' || to === '/manage/';
const isIn = (path: string, to: string) => path.startsWith(to) && (to !== '/' || path === '/');

export function Layout() {
  const { pathname } = useLocation();
  // The browser keeps the scroll position, which on another page can be below everything.
  // And on a phone the menu of a section may be wider than the screen.
  const menu = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    document.documentElement.scrollTop = 0;
    const link = menu.current?.querySelector<HTMLElement>('[aria-current]');
    if (link && menu.current) menu.current.scrollLeft = link.offsetLeft + link.offsetWidth + 16 - menu.current.clientWidth;
  }, [pathname]);
  const session = useSession();
  const sections = session
    ? [...SECTIONS, session.user.isAdmin ? { ...MANAGE, pages: [...MANAGE.pages, ACCOUNTS] } : MANAGE]
    : SECTIONS;
  const here = sections.find(({ pages }) => pages.some(([to]) => isIn(pathname, to)));

  return (
    <div className="shell">
      <header className="masthead">
        <Link to="/" className="brand"><span aria-hidden="true">♟ </span>Peterborough Chess Club</Link>
        <nav className="tabs" aria-label="Main">
          {sections.map((section) => (
            <Link key={section.label} to={section.pages[0]?.[0] ?? '/'} aria-current={section === here ? 'true' : undefined}>
              <Icon path={section.icon} />{section.label}
            </Link>
          ))}
          {/* Another app, so not a link within this one. */}
          <a href="/Chess_score_sheet_eater/"><Icon path={READER.icon} />{READER.label}</a>
        </nav>
      </header>
      {here && here.pages.length > 1 && (
        <nav className="subtabs" aria-label={here.label}>
          <div ref={menu}>{here.pages.map(([to, label]) => <NavLink key={to} to={to} end={isExact(to)}>{label}</NavLink>)}</div>
        </nav>
      )}
      <main>
        {session?.isOver && (
          <div className="notice error" role="alert">
            Your sign-in has ended. What you typed is still here.
            <a className="button" href="/manage/sign-in/" target="_blank" rel="opener">Sign in again in another tab</a>
          </div>
        )}
        <Outlet />
      </main>
      <footer>
        <p>
          Peterborough Chess Club, founded 1893. Ratings from the <a href="https://www.englishchess.org.uk/">English Chess Federation</a>.{' '}
          <a href="https://www.facebook.com/peterboroughchessclub/">Facebook</a>
          {!session && <> · <Link to="/manage/">Sign in</Link></>}
        </p>
      </footer>
    </div>
  );
}

function Icon({ path }: { path: string }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}
