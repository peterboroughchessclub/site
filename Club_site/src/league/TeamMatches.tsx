import { showDay } from '../core/days';
import type { TeamMatch } from '../core/types';

/** The club's teams against other clubs. */
export function TeamMatches({ matches }: { matches: TeamMatch[] }) {
  return (
    <ul className="card plain-list team-matches">
      {matches.map(({ id, home, away, competition, playedOn, startsAt, venue }) => (
        <li key={id}>
          <strong>{home}</strong> <span className="muted">v</span> <strong>{away}</strong><br />
          <span className="muted small">{[showDay(playedOn, 'long') + (startsAt ? ` at ${startsAt}` : ''), competition].filter(Boolean).join(' · ')}{venue && <><br />{venue}</>}</span>
        </li>
      ))}
    </ul>
  );
}
