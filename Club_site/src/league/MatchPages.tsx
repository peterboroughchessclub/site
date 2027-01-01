import { Link, useParams } from 'react-router';
import { NotFound, Page, Waiting } from '../app/Page';
import { useSession } from '../app/session';
import { showDay } from '../core/days';
import { ratingKind, ratingOn } from '../core/ratings';
import type { Match } from '../core/types';
import { usualOrder } from './CompetitionsPage';
import { useLeague, type LeagueData } from './data';
import { Choice, pageOf, Pages, SortHeader, sorted, useListAddress } from './list';
import { ScanLink } from './Fixtures';
import { MatchTable } from './MatchTable';
import { CompetitionLink, EcfLink, fullName, PlayerLink, showResult, withSeason } from './names';

export function MatchesPage() {
  const { data, error, retry } = useLeague();
  const session = useSession();
  return (
    <Page title="Matches" intro="Every game in the club’s leagues and tournaments." actions={session && <Link className="button" to="/manage/matches/new/">New match</Link>}>
      {data ? <Matches data={data} /> : <Waiting error={error} retry={retry} />}
    </Page>
  );
}

function Matches({ data }: { data: LeagueData }) {
  const address = useListAddress();
  const competition = address.get('competition');
  const surname = (id: number) => `${data.player(id).lastName} ${data.player(id).firstName}`.toLowerCase();
  const list = data.matches
    .filter((match) => !competition || String(match.competition) === competition)
    .sort((a, b) => (b.playedOn ?? '').localeCompare(a.playedOn ?? '') || b.id - a.id);
  const ordered = sorted(list, address, {
    date: (match) => match.playedOn,
    competition: (match) => data.competition(match.competition).name.toLowerCase(),
    white: (match) => surname(match.white),
    black: (match) => surname(match.black),
    result: (match) => match.result,
  });
  const { shown, page, count } = pageOf(ordered, address);
  // The games of one evening belong together, so each evening has its own shade.
  const shaded = new Set<Match>();
  let isShaded = false;
  shown.forEach((match, i) => {
    if (i > 0 && match.playedOn !== shown[i - 1]?.playedOn) isShaded = !isShaded;
    if (isShaded) shaded.add(match);
  });
  return (
    <>
      <div className="filters">
        <Choice
          address={address} name="competition" label="Competition"
          options={[['', 'All competitions'], ...data.competitions.toSorted(usualOrder).map((one): [string, string] => [String(one.id), withSeason(one)])]}
        />
        <span className="muted">{list.length} {list.length === 1 ? 'match' : 'matches'}</span>
      </div>
      {shown.length === 0 ? <p className="empty">No matches yet.</p> : (
        <MatchTable
          data={data} matches={shown} second="competition"
          rowClass={(match) => (shaded.has(match) ? 'shaded' : '')}
          header={(
            <tr>
              <SortHeader address={address} name="date">Date</SortHeader>
              <SortHeader address={address} name="competition">Competition</SortHeader>
              <SortHeader address={address} name="white" className="white">White</SortHeader>
              <SortHeader address={address} name="result" className="score">Result</SortHeader>
              <SortHeader address={address} name="black">Black</SortHeader>
            </tr>
          )}
        />
      )}
      <Pages address={address} page={page} count={count} />
    </>
  );
}

export function MatchPage() {
  const id = Number(useParams().id);
  const { data, error, retry } = useLeague();
  if (!data) return <Page title="Match"><Waiting error={error} retry={retry} /></Page>;
  const match = data.matches.find((one) => one.id === id);
  return match ? <MatchDetails data={data} match={match} /> : <NotFound />;
}

function MatchDetails({ data, match }: { data: LeagueData; match: Match }) {
  const competition = data.competition(match.competition);
  const [white, black] = [data.player(match.white), data.player(match.black)];
  const session = useSession();
  return (
    <Page actions={<><ScanLink data={data} match={match} isLong />{session && <Link className="button" to={`/manage/matches/${String(match.id)}/`}>Edit</Link>}</>} title={`${fullName(white)} v ${fullName(black)}`} intro={<CompetitionLink competition={competition} />}>
      <div className="card score-card">
        {[white, black].map((player, i) => {
          const rating = ratingOn(data.ratings, player.id, match.playedOn, ratingKind(competition));
          return (
            <div key={player.id}>
              <span className="muted small">{i === 0 ? 'White' : 'Black'}</span>
              <strong><PlayerLink player={player} /></strong>
              <span className="muted">{rating ?? 'No rating'}{player.ecfCode && <> · <EcfLink code={player.ecfCode} text="ECF" /></>}</span>
            </div>
          );
        })}
        <p className="big">{showResult(match)}</p>
      </div>
      <dl className="facts card">
        <dt>Played</dt><dd>{match.playedOn ? showDay(match.playedOn, 'long') : 'No date yet'}</dd>
        {match.round !== null && <><dt>Round</dt><dd>{match.round}</dd></>}
        {match.board !== null && <><dt>Board</dt><dd>{match.board}</dd></>}
        {match.externalUrl && <><dt>Link</dt><dd><a href={match.externalUrl}>{new URL(match.externalUrl).hostname}</a></dd></>}
        {match.notes && <><dt>Notes</dt><dd className="lines">{match.notes}</dd></>}
      </dl>
    </Page>
  );
}
