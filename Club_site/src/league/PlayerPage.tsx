import { Link, useParams } from 'react-router';
import { NotFound, Page, Waiting } from '../app/Page';
import { useSession } from '../app/session';
import { showDay } from '../core/days';
import { playerReport, type PlayedGame, type PlayerReport } from '../core/player-report';
import { isPlaying, lastLeagueGames } from '../core/ratings';
import type { Outcome } from '../core/standings';
import type { Player } from '../core/types';
import { useLeague, type LeagueData } from './data';
import { MatchTable } from './MatchTable';
import { CompetitionLink, EcfLink, fullName, PlayerLink } from './names';
import { Membership } from './PlayersPage';
import { RatingChart } from './RatingChart';
import { RATING_KINDS } from './rating-lines';

export function PlayerPage() {
  const id = Number(useParams().id);
  const { data, error, retry } = useLeague();
  if (!data) return <Page title="Player"><Waiting error={error} retry={retry} /></Page>;
  const player = data.players.find((one) => one.id === id);
  // Keyed, so that an opened match list is not still open on the next player's page.
  return player ? <PlayerDetails key={id} data={data} player={player} /> : <NotFound />;
}

function PlayerDetails({ data, player }: { data: LeagueData; player: Player }) {
  const report = playerReport(data, data.ratings, player.id);
  const lastGame = lastLeagueGames(data).get(player.id);
  const active = isPlaying(player, lastGame, data.today);
  const ratings = data.ratings[player.id] ?? {};
  const latest = RATING_KINDS.flatMap(({ kind, label }) => {
    const last = ratings[kind]?.at(-1);
    return last ? [{ label, month: last[0], rating: last[1], category: last[2] }] : [];
  });
  const matches = report.matches.toSorted((a, b) => (b.playedOn ?? '').localeCompare(a.playedOn ?? '') || b.id - a.id);
  const outcomes = new Map(report.games.map(({ match, outcome }) => [match, outcome]));
  const session = useSession();
  return (
    <Page
      actions={session && <Link className="button" to={`/manage/players/${String(player.id)}/`}>Edit, email and phone</Link>}
      title={fullName(player)}
      intro={(
        <>
          <span className={active ? 'badge good' : 'badge'}>{active ? 'Active' : 'Not active'}</span>{' '}
          {player.isActive === 0 && <span className="badge">Former member</span>}{' '}
          {lastGame?.playedOn ? `Last league game ${showDay(lastGame.playedOn)}` : 'No league games yet'}
        </>
      )}
    >
      <section>
        <h2>ECF ratings</h2>
        {latest.length > 0 && (
          <div className="stats">
            {latest.map(({ label, month, rating, category }) => <Stat key={label} value={`${String(rating)}${category && ` ${category}`}`} label={`${label}, ${showDay(month, 'month')}`} />)}
          </div>
        )}
        {latest.length > 0 && <RatingChart ratings={ratings} />}
        {latest.length === 0 && <p className="empty">{player.ecfCode ? 'No ratings yet.' : 'This player has no ECF code, so there are no ratings.'}</p>}
        {player.ecfCode && (
          <p>ECF membership: <Membership player={player} today={data.today} />. <EcfLink code={player.ecfCode} text={`ECF profile (${player.ecfCode})`} /></p>
        )}
      </section>

      <section>
        <h2>Games at the club</h2>
        {report.games.length > 0 ? <Report report={report} /> : <p className="empty">No games yet.</p>}
      </section>

      {matches.length > 0 && (
        <details open={matches.length <= 12}>
          <summary><h2>All matches ({matches.length})</h2></summary>
          <MatchTable data={data} matches={matches} second="competition" rowClass={(match) => outcomes.get(match) ?? ''} />
        </details>
      )}
    </Page>
  );
}

const Stat = ({ value, label }: { value: string | number; label: string }) => (
  <div className="stat"><strong>{value}</strong><span>{label}</span></div>
);

function Report({ report: { games, averageOpponent, bestWin, worstLoss, topRival, competitions } }: { report: PlayerReport }) {
  return (
    <>
      <div className="stats">
        <Stat value={games.length} label="Games" />
        <Stat value={averageOpponent ?? '–'} label="Average opponent" />
        <Stat value={competitions.length} label="Competitions" />
      </div>
      <div className="two">
        <dl className="facts card">
          <dt>Best win</dt><dd><Extreme game={bestWin} /></dd>
          <dt>Worst loss</dt><dd><Extreme game={worstLoss} /></dd>
          <dt>Top rival</dt>
          <dd>
            {topRival && (
              <><PlayerLink player={topRival.opponent} />, {topRival.games} {topRival.games === 1 ? 'game' : 'games'}: {topRival.results.win} won, {topRival.results.draw} drawn, {topRival.results.loss} lost</>
            )}
          </dd>
        </dl>
        <div className="table">
          <table>
            <thead><tr><th>With</th><th className="number">Won</th><th className="number">Drawn</th><th className="number">Lost</th></tr></thead>
            <tbody><Colour name="White" games={games.filter(({ isWhite }) => isWhite)} /><Colour name="Black" games={games.filter(({ isWhite }) => !isWhite)} /></tbody>
          </table>
        </div>
      </div>
      <p>Played in {competitions.map((competition, i) => <span key={competition.id}>{i > 0 && ', '}<CompetitionLink competition={competition} /></span>)}.</p>
    </>
  );
}

function Extreme({ game }: { game: PlayedGame | null }) {
  if (!game) return <span className="muted">Not enough rated games</span>;
  const { opponent, opponentRating, difference } = game;
  return (
    <>
      <PlayerLink player={opponent} /> <span className="rating">{opponentRating}</span>{' '}
      <span className="muted">({difference === 0 ? 'same rating' : `${String(Math.abs(difference ?? 0))} ${(difference ?? 0) > 0 ? 'higher' : 'lower'}`})</span>
    </>
  );
}

function Colour({ name, games }: { name: string; games: PlayedGame[] }) {
  return (
    <tr>
      <th scope="row">{name}</th>
      {(['win', 'draw', 'loss'] satisfies Outcome[]).map((outcome) => {
        const count = games.filter((game) => game.outcome === outcome).length;
        return <td key={outcome} className="number">{games.length ? <>{Math.round((100 * count) / games.length)}% <span className="muted">({count})</span></> : '–'}</td>;
      })}
    </tr>
  );
}
