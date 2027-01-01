import { CLUB_MENU } from '../../../Chess_score_sheet_eater/src/app/club-menu';
import { Icon } from '../app/Icon';
import { showDay } from '../core/days';
import { inOrder, scanAddress } from '../core/fixtures';
import type { Match } from '../core/types';
import { usualOrder } from './CompetitionsPage';
import type { LeagueData } from './data';
import { CompetitionLink, fullName, PlayerLink } from './names';

/** Games to be played, a card for each round of each competition. */
export function Fixtures({ data, matches, isNamed = true }: { data: LeagueData; matches: Match[]; isNamed?: boolean }) {
  const rounds = [...Map.groupBy(matches.toSorted(inOrder), ({ competition, round, playedOn }) => [competition, round, playedOn].join('/')).entries()]
    .flatMap(([key, games]) => (games[0] ? [{ key, games, first: games[0], competition: data.competition(games[0].competition) }] : []))
    .sort((a, b) => (a.first.playedOn ?? '').localeCompare(b.first.playedOn ?? '') || usualOrder(a.competition, b.competition));
  return (
    <div className="boards">
      {rounds.map(({ key, games, first, competition }) => (
        <div key={key} className="board fixtures">
          <div>
            {isNamed && <h3><CompetitionLink competition={competition} /></h3>}
            <p className="muted">{first.round !== null && `Round ${String(first.round)}, `}{first.playedOn ? showDay(first.playedOn, 'long') : 'no date yet'}</p>
          </div>
          <ul className="card plain-list">
            {games.map((match) => (
              <li key={match.id}>
                <span className="muted small">{match.board ?? ''}</span>
                <span><PlayerLink player={data.player(match.white)} /> <span className="muted">v</span> <PlayerLink player={data.player(match.black)} /></span>
                <ScanLink data={data} match={match} />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** To the score sheet reader, which is a separate app, so not a link of this one. */
export function ScanLink({ data, match, isLong = false }: { data: LeagueData; match: Match; isLong?: boolean }) {
  const [white, black] = [data.player(match.white), data.player(match.black)];
  const label = `Scan the score sheet of ${fullName(white)} v ${fullName(black)}`;
  return (
    <a className={isLong ? 'button' : 'scan'} href={scanAddress(match, data.competition(match.competition), white, black)} aria-label={label} title={isLong ? undefined : label}>
      <Icon path={CLUB_MENU.reader.icon} />{isLong && 'Scan the score sheet'}
    </a>
  );
}
