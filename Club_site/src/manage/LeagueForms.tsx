import { useNavigate, useParams, useSearchParams } from 'react-router';
import { NotFound, Page, Waiting } from '../app/Page';
import { leagueSource, useAnswer } from '../app/service';
import { askAsEditor } from '../app/session';
import { byName } from '../core/ratings';
import type { Competition, Match, PrivatePlayer } from '../core/types';
import { usualOrder } from '../league/CompetitionsPage';
import { useLeague, type LeagueData } from '../league/data';
import { UpdateButton } from '../league/UpdateButton';
import { fullName, KINDS, TIME_CONTROLS, withSeason } from '../league/names';
import { numberOf, RecordForm, valuesOf, type Field, type Values } from './RecordForm';

/** `new` in the address is something to add. */
function useRow(): number | 'new' {
  const { id } = useParams();
  return id === 'new' ? 'new' : Number(id);
}

/** Adds or changes a row of a table, and has the pages show it before anyone looks. */
export async function store(table: string, row: number | 'new', body: unknown): Promise<number> {
  const added = await askAsEditor<{ id: number } | null>(`/edit/${table}${row === 'new' ? '' : `/${String(row)}`}`, { method: row === 'new' ? 'POST' : 'PUT', body });
  await leagueSource.refresh(true);
  return row === 'new' ? (added?.id ?? 0) : row;
}

export async function erase(table: string, row: number): Promise<void> {
  await askAsEditor(`/edit/${table}/${String(row)}`, { method: 'DELETE' });
  await leagueSource.refresh(true);
}

const PLAYER: Field[] = [
  { name: 'firstName', label: 'First name', required: true, most: 60 },
  { name: 'lastName', label: 'Last name', required: true, most: 60 },
  { name: 'ecfCode', label: 'ECF code', hint: 'Six digits and a letter, like 356372J. Leave it empty if there is none.' },
  { name: 'isActive', label: 'Member of the club', type: 'check', hint: 'Take away the tick for a former member. Their games stay.' },
  { name: 'email', label: 'Email', type: 'email', hint: 'Email, phone and notes are only shown to people who signed in.' },
  { name: 'phone', label: 'Phone', type: 'tel', most: 30 },
  { name: 'joinedOn', label: 'Joined on', type: 'date' },
  { name: 'notes', label: 'Notes', type: 'area' },
];

export function EditPlayer() {
  const row = useRow();
  const navigate = useNavigate();
  const { data, error, retry } = useAnswer<PrivatePlayer[]>(askAsEditor, '/edit/players');
  if (!data) return <Page title="Player"><Waiting error={error} retry={retry} /></Page>;
  const player = data.find(({ id }) => id === row);
  if (row !== 'new' && !player) return <NotFound />;
  return (
    <Page
      title={player ? fullName(player) : 'New player'} intro={player?.ecfProblem && `The last update from the ECF failed: ${player.ecfProblem}`}
      actions={player?.ecfCode && <UpdateButton path={`/edit/players/${String(player.id)}/update`} />}
    >
      <div className="narrow">
        <RecordForm
          key={row} fields={PLAYER} initial={valuesOf(PLAYER, player ?? { isActive: 1 })}
          save={async (values) => { await navigate(`/players/${String(await store('players', row, values))}/`); }}
          {...(player && {
            remove: {
              question: `Delete ${fullName(player)}? This is only possible without any games. For a former member, take away the tick instead.`,
              run: async () => {
                await erase('players', player.id);
                await navigate('/players/');
              },
            },
          })}
        />
      </div>
    </Page>
  );
}

export function EditCompetition() {
  const row = useRow();
  const navigate = useNavigate();
  const { data, error, retry } = useLeague();
  if (!data) return <Page title="Competition"><Waiting error={error} retry={retry} /></Page>;
  const competition = data.competitions.find(({ id }) => id === row);
  if (row !== 'new' && !competition) return <NotFound />;
  const fields = competitionFields(data.competitions.filter((one) => one !== competition).sort(usualOrder));
  const games = data.matches.filter((match) => match.competition === row).length;
  return (
    <Page title={competition?.name ?? 'New competition'}>
      <div className="narrow">
        <RecordForm
          key={row} fields={fields} initial={valuesOf(fields, competition ?? { kind: 'LEAGUE', timeControl: 'CLASSICAL', isActive: 1 })}
          save={async (values) => {
            const body = { ...values, previousSeason: numberOf(values['previousSeason']) };
            await navigate(`/competitions/${String(await store('competitions', row, body))}/`);
          }}
          {...(competition && {
            remove: {
              question: `Delete ${competition.name} with its ${String(games)} matches, byes and entrants? This cannot be undone.`,
              run: async () => {
                await erase('competitions', competition.id);
                await navigate('/competitions/');
              },
            },
          })}
        />
      </div>
    </Page>
  );
}

const competitionFields = (others: Competition[]): Field[] => [
  { name: 'name', label: 'Name', required: true, most: 120 },
  { name: 'season', label: 'Season', most: 20, hint: 'For example 2026/27.' },
  { name: 'kind', label: 'Type', type: 'choice', options: Object.entries(KINDS) },
  { name: 'timeControl', label: 'Time control', type: 'choice', options: Object.entries(TIME_CONTROLS) },
  { name: 'startDate', label: 'Starts on', type: 'date' },
  { name: 'endDate', label: 'Ends on', type: 'date' },
  { name: 'isActive', label: 'Running', type: 'check' },
  { name: 'externalUrl', label: 'ECF page', type: 'url', hint: 'The address of the page with the games. Results then come in by themselves.' },
  { name: 'previousSeason', label: 'The same division last season', type: 'choice', options: [['', 'None'], ...others.map((one): [string, string] => [String(one.id), withSeason(one)])], hint: 'Used when pairing: who met last season?' },
  { name: 'location', label: 'Place', most: 120 },
  { name: 'description', label: 'Description', type: 'area' },
];

export function EditMatch() {
  const row = useRow();
  const [params] = useSearchParams();
  const { data, error, retry } = useLeague();
  if (!data) return <Page title="Match"><Waiting error={error} retry={retry} /></Page>;
  const match = data.matches.find(({ id }) => id === row);
  if (row !== 'new' && !match) return <NotFound />;
  const given = Object.fromEntries(params);
  return <MatchForm key={row} data={data} row={row} match={match} initial={match ?? { result: 'UNPLAYED', ...given }} />;
}

function MatchForm({ data, row, match, initial }: { data: LeagueData; row: number | 'new'; match: Match | undefined; initial: object }) {
  const navigate = useNavigate();
  const notes: Field = { name: 'notes', label: 'Notes', type: 'area' };
  const isOfficial = match?.fromEcf === 1;
  const fields = isOfficial ? [notes] : [...matchFields(data, match), notes];
  const save = async (values: Values) => {
    const numbers = Object.fromEntries(['competition', 'white', 'black', 'round', 'board'].map((name) => [name, numberOf(values[name])]));
    if (!isOfficial && values['white'] === values['black']) throw new Error('black: nobody plays against themselves');
    const id = await store('matches', row, isOfficial ? values : { ...values, ...numbers });
    await navigate(`/matches/${String(id)}/`);
  };
  return (
    <Page
      title={match ? `${fullName(data.player(match.white))} v ${fullName(data.player(match.black))}` : 'New match'}
      intro={isOfficial && 'This result is from the ECF. Only the notes can be changed here, and the date on the results page of the competition.'}
    >
      <div className="narrow">
        <RecordForm
          fields={fields} initial={valuesOf(fields, initial)} save={save}
          {...(match && {
            remove: {
              question: isOfficial ? 'Delete this match? The next update from the ECF brings it back if it is still there.' : 'Delete this match? This cannot be undone.',
              run: async () => {
                await erase('matches', match.id);
                await navigate(`/competitions/${String(match.competition)}/`);
              },
            },
          })}
        />
      </div>
    </Page>
  );
}

function matchFields(data: LeagueData, match: Match | undefined): Field[] {
  // Former members cannot get new games, but an old match still shows who played it.
  const players = data.players
    .filter(({ id, isActive }) => isActive === 1 || id === match?.white || id === match?.black)
    .sort(byName)
    .map((player): [string, string] => [String(player.id), fullName(player)]);
  const choose: [string, string] = ['', 'Choose…'];
  return [
    { name: 'competition', label: 'Competition', type: 'choice', required: true, options: [choose, ...data.competitions.toSorted(usualOrder).map((one): [string, string] => [String(one.id), withSeason(one)])] },
    { name: 'white', label: 'White', type: 'choice', required: true, options: [choose, ...players] },
    { name: 'black', label: 'Black', type: 'choice', required: true, options: [choose, ...players] },
    { name: 'result', label: 'Result', type: 'choice', options: [['UNPLAYED', 'Not played yet'], ['1-0', '1–0, White won'], ['0.5-0.5', '½–½, a draw'], ['0-1', '0–1, Black won']] },
    { name: 'playedOn', label: 'Date', type: 'date' },
    { name: 'round', label: 'Round', type: 'number' },
    { name: 'board', label: 'Board', type: 'number' },
    { name: 'externalUrl', label: 'Link', type: 'url' },
  ];
}
