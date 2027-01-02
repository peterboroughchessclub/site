import { Link, useNavigate, useParams } from 'react-router';
import { NotFound, Page, Waiting } from '../app/Page';
import { useAnswer } from '../app/service';
import { askAsEditor } from '../app/session';
import { showDay } from '../core/days';
import { upcoming } from '../core/team-matches';
import { useLeague } from '../league/data';
import { TeamMatches } from '../league/TeamMatches';
import { UpdateButton } from '../league/UpdateButton';
import { erase, store } from './LeagueForms';
import { RecordForm, valuesOf, type Field } from './RecordForm';

const LMS = 'https://lms.englishchess.org.uk/lms/club/1725/fixtures';

export function TeamMatchesToEdit() {
  const { data, error, retry } = useLeague();
  const last = useAnswer<{ ecfTriedAt: string | null; ecfProblem: string }>(askAsEditor, '/edit/teamMatches');
  if (!data) return <Page title="Team matches"><Waiting error={error} retry={retry} /></Page>;
  const matches = upcoming(data.teamMatches, data.today);
  const official = matches.filter(({ fromEcf }) => fromEcf === 1);
  const own = matches.filter(({ fromEcf }) => fromEcf === 0);
  return (
    <Page title="Team matches" intro="The club’s teams against other clubs." actions={<Link className="button" to="/manage/team-matches/new/">New team match</Link>}>
      <section className="stack">
        <h2>From the ECF</h2>
        <p>These come from <a href={LMS}>the club’s page on the ECF’s league website</a> every day by themselves.{last.data?.ecfTriedAt && ` Last asked on ${showDay(last.data.ecfTriedAt.slice(0, 10))}.`}</p>
        {last.data?.ecfProblem && <p className="notice error">The last update failed: {last.data.ecfProblem}</p>}
        <div className="actions"><UpdateButton path="/edit/teamMatches" method="PUT" onDone={last.retry} /></div>
        {official.length > 0 && <TeamMatches matches={official} />}
      </section>
      {own.length > 0 && (
        <section>
          <h2>Added by hand</h2>
          <ul>{own.map((match) => <li key={match.id}><Link to={`/manage/team-matches/${String(match.id)}/`}>{match.home} v {match.away}</Link>, {showDay(match.playedOn)}</li>)}</ul>
        </section>
      )}
    </Page>
  );
}

const FIELDS: Field[] = [
  { name: 'home', label: 'Home team', required: true, most: 120, hint: 'For example Peterborough A.' },
  { name: 'away', label: 'Away team', required: true, most: 120 },
  { name: 'playedOn', label: 'Date', type: 'date', required: true },
  { name: 'startsAt', label: 'Time', most: 5, hint: 'For example 19:30.' },
  { name: 'competition', label: 'League', most: 120, hint: 'For example Cambs Division 1.' },
  { name: 'venue', label: 'Place', most: 300 },
];

export function EditTeamMatch() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { data, error, retry } = useLeague();
  if (!data) return <Page title="Team match"><Waiting error={error} retry={retry} /></Page>;
  // The next update would undo a change to one from the ECF.
  const match = data.teamMatches.find((one) => String(one.id) === id && one.fromEcf === 0);
  if (id !== 'new' && !match) return <NotFound />;
  const leave = () => navigate('/manage/team-matches/');
  return (
    <Page title={match ? `${match.home} v ${match.away}` : 'New team match'}>
      <div className="narrow">
        <RecordForm
          key={id} fields={FIELDS} initial={valuesOf(FIELDS, match)}
          save={async (values) => { await store('teamMatches', match?.id ?? 'new', values); await leave(); }}
          {...(match && { remove: { question: 'Delete this team match?', run: async () => { await erase('teamMatches', match.id); await leave(); } } })}
        />
      </div>
    </Page>
  );
}
