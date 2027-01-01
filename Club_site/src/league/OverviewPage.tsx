import { useSearchParams } from 'react-router';
import { Page, Waiting } from '../app/Page';
import { isDay, lastMonths, showDay } from '../core/days';
import { isPlaying, lastLeagueGames, ratingChanges } from '../core/ratings';
import { standings } from '../core/standings';
import { usualOrder } from './CompetitionsPage';
import { useLeague, type LeagueData } from './data';
import { CompetitionLink, PlayerLink, showPoints } from './names';
import { PictureButton } from './PictureButton';
import { drawRatingChanges } from './pictures';

export function OverviewPage() {
  const { data, error, retry } = useLeague();
  return (
    <Page title="Overview" intro="Who leads in the running leagues, and how members’ ratings are moving.">
      {data ? <Overview data={data} /> : <Waiting error={error} retry={retry} />}
    </Page>
  );
}

function Overview({ data }: { data: LeagueData }) {
  const lastGames = lastLeagueGames(data);
  const active = data.players.filter((player) => isPlaying(player, lastGames.get(player.id), data.today));
  const running = data.competitions.filter(({ isActive }) => isActive === 1).sort(usualOrder);
  const leagues = running.filter(({ kind }) => kind === 'LEAGUE');
  return (
    <>
      <div className="stats">
        <div className="stat"><strong>{active.length}</strong><span>Active players</span></div>
        <div className="stat"><strong>{running.length}</strong><span>Running competitions</span></div>
      </div>
      <div className="two">
        <section>
          <h2>Leaderboards</h2>
          {leagues.length === 0 && <p className="empty">No leagues are running.</p>}
          {leagues.map((competition) => {
            const leaders = standings(data, competition.id).slice(0, 3);
            return (
              <div key={competition.id} className="board">
                <h3><CompetitionLink competition={competition} /></h3>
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
        </section>
        <RatingChanges data={data} players={active} />
      </div>
    </>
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
