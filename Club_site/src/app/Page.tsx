import type { ReactNode } from 'react';

const CLUB = 'Peterborough Chess Club';

/** The top of every page, and its title in the browser's tab. */
export function Page({ title, intro, actions, children }: { title: string; intro?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <>
      <title>{title === CLUB ? CLUB : `${title} · ${CLUB}`}</title>
      <div className="page-head">
        <div>
          <h1>{title}</h1>
          {intro && <p className="muted">{intro}</p>}
        </div>
        {actions && <div className="actions">{actions}</div>}
      </div>
      {children}
    </>
  );
}

export function Waiting({ error, retry }: { error: string | null; retry: () => void }) {
  if (!error) return <p className="empty" role="status">Loading…</p>;
  return (
    <div className="notice error" role="alert">
      {error}
      <button type="button" className="button" onClick={retry}>Try again</button>
    </div>
  );
}

export function NotFound() {
  return <Page title="Page not found" intro="This address leads nowhere. It may be old, or have a typing mistake."><a className="button" href="/">To the front page</a></Page>;
}
