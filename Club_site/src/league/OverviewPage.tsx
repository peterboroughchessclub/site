import { useMemo } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Page, Waiting } from '../app/Page';
import { roundsSoFar } from '../core/club-night';
import { addDays, isDay, lastMonths, showDay } from '../core/days';
import { fixtures } from '../core/fixtures';
import { isPlaying, lastLeagueGames, ratingChanges } from '../core/ratings';
import { standings } from '../core/standings';
import { TEAM_MATCHES_PAGE, upcoming } from '../core/team-matches';
import { usualOrder } from './CompetitionsPage';
import { useLeague, type LeagueData } from './data';
import { Fixtures, SoFar } from './Fixtures';
import { CompetitionLink, PlayerLink, shortName, showPoints } from './names';
import { PictureButton } from './PictureButton';
import { drawRatingChanges } from './pictures';
import { TeamMatches } from './TeamMatches';

export function OverviewPage() {
  const { data, error, retry } = useLeague();
  return (
    <Page title="Overview" intro="See who leads each league and how members’ ratings are moving.">
      {data ? <Overview data={data} /> : <Waiting error={error} retry={retry} />}
    </Page>
  );
}

function Overview({ data }: { data: LeagueData }) {
  const lastGames = lastLeagueGames(data);
  const active = data.players.filter((player) => isPlaying(player, lastGames.get(player.id), data.today));
  const running = data.competitions.filter(({ isActive }) => isActive === 1);
  return (
    <>
      <div className="stats">
        <div className="stat"><strong>{active.length}</strong><span>Active players</span></div>
        <div className="stat"><strong>{running.length}</strong><span>Running competitions</span></div>
      </div>
      <NextGames data={data} until={addDays(data.today, 14)} />
      <div className="two">
        <section>
          <h2>Leaderboards</h2>
          <Leaderboards data={data} />
        </section>
        <RatingChanges data={data} players={active} />
      </div>
    </>
  );
}

/** Nothing at all between rounds. `until` is the last day to show, `most` how many team matches there is space for. */
export function NextGames({ data, until, most }: { data: LeagueData; until?: string; most?: number }) {
  const isSoon = (day: string | null) => until === undefined || (day ?? '') <= until;
  const matches = fixtures(data, data.today).filter(({ playedOn }) => isSoon(playedOn));
  const rounds = useMemo(() => roundsSoFar(data, data.today), [data]).filter(({ day }) => isSoon(day));
  const all = upcoming(data.teamMatches, data.today);
  const teams = all.filter(({ playedOn }) => isSoon(playedOn)).slice(0, most);
  return (
    <>
      {(matches.length > 0 || rounds.length > 0) && (
        <section>
          <h2>Fixtures</h2>
          {matches.length > 0 && <Fixtures data={data} matches={matches} />}
          {rounds.length > 0 && <SoFar data={data} rounds={rounds} />}
        </section>
      )}
      {teams.length > 0 && (
        <section>
          <div className="page-head"><h2>Team matches</h2>{all.length > teams.length && <a href={TEAM_MATCHES_PAGE}>All on the ECF website</a>}</div>
          <TeamMatches matches={teams} />
        </section>
      )}
    </>
  );
}

/** The first three of every league that is running. */
export function Leaderboards({ data }: { data: LeagueData }) {
  const leagues = data.competitions.filter(({ isActive, kind }) => isActive === 1 && kind === 'LEAGUE').sort(usualOrder);
  return (
    <div className="boards">
      {leagues.length === 0 && <p className="empty">No leagues are running.</p>}
      {leagues.map((competition) => {
        const leaders = standings(data, competition.id).slice(0, 3);
        return (
          <div key={competition.id} className="board">
            <div className="page-head">
              <h3><CompetitionLink competition={competition} /></h3>
              <Link className="more" to={`/competitions/${String(competition.id)}/`}>Full table <span className="visually-hidden">of {shortName(competition)}</span></Link>
            </div>
            {leaders.length === 0 ? <p className="muted">Nobody has played yet.</p> : (
              <ol className="card plain-list">
                {leaders.map(({ player, wins, draws, losses, specialPoints, points }, i) => (
                  <li key={player.id}>
                    <span className={`place place-${String(i + 1)}`}>{i + 1}</span>
                    <span><PlayerLink player={player} /><br />
                      <span className="muted small">{wins} won, {draws} drawn, {losses} lost{specialPoints > 0 && `, ${showPoints(specialPoints)} without a game`}</span>
                    </span>
                    <strong>{showPoints(points)}</strong>
                  </li>
                ))}
              </ol>
            )}
          </div>
        );
      })}
    </div>
  );
}

function RatingChanges({ data, players }: { data: LeagueData; players: LeagueData['players'] }) {
  const [params, setParams] = useSearchParams();
  const usual = lastMonths(data.today);
  const given = (name: 'from' | 'to') => (isDay(params.get(name)) ? (params.get(name) ?? '') : usual[name]);
  const [from = '', to = ''] = [given('from'), given('to')].sort();
  const changes = ratingChanges(players, data.ratings, from, to);
  const choose = (name: string, value: string) => {
    // While someone types a date, the box is empty for a moment.
    if (value) setParams({ from, to, [name]: value }, { replace: true, preventScrollReset: true });
  };
  return (
    <section>
      <div className="page-head">
        <h2>Rating changes</h2>
        {changes.length > 0 && <PictureButton name={`Rating changes ${from} to ${to}`} draw={() => drawRatingChanges(changes, from, to)} />}
      </div>
      <div className="filters">
        <label>From <input type="date" value={from} onChange={(event) => { choose('from', event.target.value); }} /></label>
        <label>To <input type="date" value={to} onChange={(event) => { choose('to', event.target.value); }} /></label>
      </div>
      {changes.length === 0 ? <p className="empty">No active player had a rating by {showDay(to)}.</p> : (
        <div className="table">
          <table>
            <thead><tr><th>Player</th><th className="number">Standard</th><th className="number">Change</th></tr></thead>
            <tbody>
              {changes.map(({ player, rating, before, change }) => (
                <tr key={player.id}>
                  <td><PlayerLink player={player} /></td>
                  <td className="number"><strong>{rating}</strong></td>
                  <td className="number"><Change change={change} title={before === null ? `No rating yet on ${showDay(from)}` : `${String(before)} to ${String(rating)}`} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Change({ change, title }: { change: number | null; title: string }) {
  if (change === null) return <span className="badge" title={title}>new</span>;
  if (change === 0) return <span className="muted" title={title}>0</span>;
  return <span className={change > 0 ? 'up' : 'down'} title={title}>{change > 0 ? `▲ +${String(change)}` : `▼ ${String(change)}`}</span>;
}
