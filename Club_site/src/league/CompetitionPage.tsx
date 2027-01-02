import { Fragment } from 'react';
import { Link, useParams } from 'react-router';
import { NotFound, Page, Waiting } from '../app/Page';
import { useSession } from '../app/session';
import { roundsSoFar } from '../core/club-night';
import { layoutOf } from '../core/ecf';
import { byName, membership } from '../core/ratings';
import { crossTable, type Cell, type CrossTable } from '../core/standings';
import { SPECIAL_POINTS, type Competition, type Match, type SpecialKind } from '../core/types';
import { showPeriod } from './CompetitionsPage';
import { useLeague, type LeagueData } from './data';
import { Fixtures, SoFar } from './Fixtures';
import { MatchTable } from './MatchTable';
import { CompetitionLink, fullName, KINDS, PlayerLink, shortName, showPoints, TIME_CONTROLS } from './names';
import { PictureButton } from './PictureButton';
import { drawStandings } from './pictures';
import { UpdateButton } from './UpdateButton';

export function CompetitionPage() {
  const id = Number(useParams().id);
  const { data, error, retry } = useLeague();
  if (!data) return <Page title="Competition"><Waiting error={error} retry={retry} /></Page>;
  const competition = data.competitions.find((one) => one.id === id);
  return competition ? <CompetitionDetails data={data} competition={competition} /> : <NotFound />;
}

function CompetitionDetails({ data, competition }: { data: LeagueData; competition: Competition }) {
  const { id, name, kind, timeControl, season, isActive, location, description, externalUrl, previousSeason } = competition;
  const table = crossTable(data, competition, data.ratings, data.today);
  const all = data.matches.filter((match) => match.competition === id);
  const matches = all.filter(({ result }) => result !== 'UNPLAYED').sort(newestFirst);
  const waiting = all.filter(({ result }) => result === 'UNPLAYED');
  const soFar = roundsSoFar(data, data.today).filter((round) => round.competition.id === id);
  const entrants = data.entrants.filter((entrant) => entrant.competition === id).map(({ player }) => data.player(player)).sort(byName);
  const session = useSession();
  const edit = `/manage/competitions/${String(id)}`;
  const people = new Set(table.rows.map(({ player }) => player));
  const lapsed = [...people].filter((player) => membership(player, data.today) === 'lapsed').sort(byName);
  return (
    <Page
      title={shortName(competition)}
      intro={<>{KINDS[kind]}, {TIME_CONTROLS[timeControl].toLowerCase()}{season && `, season ${season}`} <span className={isActive ? 'badge good' : 'badge'}>{isActive ? 'Running' : 'Finished'}</span></>}
      actions={table.rows.length > 0 && <PictureButton name={`${name} standings`} draw={() => drawStandings(competition, table)} />}
    >
      {session && (
        <nav className="card editing" aria-label="Edit this competition">
          <Link className="button primary" to={`${edit}/results/`}>Results and dates</Link>
          {kind === 'LEAGUE' && <Link className="button" to={`${edit}/pairing/`}>Pair the next round</Link>}
          <Link className="button" to={`${edit}/entrants/`}>Entrants</Link>
          <Link className="button" to={`${edit}/`}>Edit</Link>
          {layoutOf(externalUrl) && <UpdateButton path={`/edit/competitions/${String(id)}/update`} />}
        </nav>
      )}
      {/* Not for everyone: a public page should not point at people for this. */}
      {session && isActive === 1 && lapsed.length > 0 && (
        <p className="notice info"><span>ECF membership expired, so no rated games: {lapsed.map((player, i) => <span key={player.id}>{i > 0 && ', '}<PlayerLink player={player} /></span>)}</span></p>
      )}
      {(waiting.length > 0 || soFar.length > 0) && (
        <section>
          <h2>Fixtures</h2>
          {waiting.length > 0 && <Fixtures data={data} matches={waiting} isNamed={false} />}
          {soFar.length > 0 && <SoFar data={data} rounds={soFar} isNamed={false} />}
        </section>
      )}
      {table.rows.length > 0 ? <Standings table={table} /> : <p className="empty">Nobody has played or entered yet.</p>}

      <section>
        <h2>Matches</h2>
        {matches.length > 0 ? <MatchTable data={data} matches={matches} second="round" /> : <p className="empty">No results yet.</p>}
      </section>

      <section>
        <h2>About this competition</h2>
        <dl className="facts card">
          <dt>Dates</dt><dd>{showPeriod(competition)}</dd>
          {location && <><dt>Place</dt><dd>{location}</dd></>}
          {description && <><dt>Description</dt><dd className="lines">{description}</dd></>}
          {previousSeason !== null && <><dt>Last season</dt><dd><CompetitionLink competition={data.competition(previousSeason)} /></dd></>}
          {externalUrl && <><dt>Official page</dt><dd><a href={externalUrl}>{new URL(externalUrl).hostname}</a></dd></>}
          {entrants.length > 0 && (
            <><dt>Entrants ({entrants.length})</dt><dd>{entrants.map((player, i) => <span key={player.id}>{i > 0 && ', '}<PlayerLink player={player} /></span>)}</dd></>
          )}
        </dl>
      </section>
    </Page>
  );
}

const newestFirst = (a: Match, b: Match) =>
  (b.playedOn ?? '').localeCompare(a.playedOn ?? '') || (b.round ?? 0) - (a.round ?? 0) || (a.board ?? 0) - (b.board ?? 0);

export const SPECIALS: Record<SpecialKind, string> = {
  CW: 'club win', C: 'club match', R: 'requested bye', B: 'bye', W: 'win by the club’s decision', D: 'draw by the club’s decision', L: 'loss by the club’s decision',
};
const SIGNS = { win: '+', draw: '=', loss: '–' };

function Standings({ table: { rounds, rows } }: { table: CrossTable }) {
  return (
    <section>
      <div className="table">
        <table className="cross">
          <thead>
            <tr>
              <th className="rank">#</th>
              <th className="name">Player</th>
              <th className="number">Points</th>
              <th className="number">Games</th>
              <th className="number extra" title="The rating that would fit these results. Shown after four games against rated opponents.">Perf.</th>
              {rounds.map((round) => <th key={round} className="cell">R{round}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ player, rank, rating, points, played, performance, cells }) => (
              <tr key={player.id}>
                <td className="rank"><span className={`place place-${String(rank)}`}>{rank}</span></td>
                <td className="name"><PlayerLink player={player} />{rating !== null && <> <span className="rating">{rating}</span></>}</td>
                <td className="number"><strong>{showPoints(points)}</strong></td>
                <td className="number">{played}</td>
                <td className="number muted extra">{performance ?? '–'}</td>
                {cells.map((cell, i) => <td key={rounds[i]} className="cell"><Results cells={cell} /></td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <details className="key">
        <summary>What the results mean</summary>
        <p><span className="result win">3+</span> won against number 3, <span className="result draw">3=</span> drew, <span className="result loss">3–</span> lost.</p>
        <p>Without a game on the night:</p>
        <ul>
          {(Object.keys(SPECIALS) as SpecialKind[]).map((kind) => (
            <li key={kind}><span className={`result ${kind}`}>{kind}</span> {SPECIALS[kind]} ({showPoints(SPECIAL_POINTS[kind])})</li>
          ))}
        </ul>
      </details>
    </section>
  );
}

function Results({ cells }: { cells: Cell[] }) {
  if (cells.length === 0) return <span className="muted" aria-label="nothing">·</span>;
  return cells.map((cell, i) => <Fragment key={i}>{i > 0 && ' '}<Result cell={cell} /></Fragment>);
}

function Result({ cell }: { cell: Cell }) {
  if (cell.type === 'special') {
    return <span className={`result ${cell.kind}`} title={`${SPECIALS[cell.kind]}, ${showPoints(cell.points)}`}>{cell.kind}</span>;
  }
  const { outcome, opponent, opponentRank, isWhite } = cell;
  return (
    <span className={`result ${outcome}`} title={`${outcome} with ${isWhite ? 'White' : 'Black'} against ${fullName(opponent)}`}>
      {opponentRank}{SIGNS[outcome]}
    </span>
  );
}
