import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { NotFound, Page, Waiting } from '../app/Page';
import { leagueSource, messageOf, useAnswer } from '../app/service';
import { askAsEditor } from '../app/session';
import { isDay, showDay } from '../core/days';
import { nextRound } from '../core/fixtures';
import { MOST_PLAYERS, proposeRound, USUAL_WEIGHTS, type PairingType, type Round } from '../core/pairing';
import { participants } from '../core/standings';
import type { ClubNight, Competition } from '../core/types';
import { useLeague, type LeagueData } from '../league/data';
import { CompetitionLink, fullName, PlayerLink, shortName } from '../league/names';
import { TeamMatches } from '../league/TeamMatches';
import { toggled } from './Entrants';
import { TYPES, type Templates } from './PairingTemplates';

export function PairingPage() {
  const id = Number(useParams().id);
  const { data, error, retry } = useLeague();
  const templates = useAnswer<Templates>(askAsEditor, '/edit/templates');
  // Someone may have answered since this browser last looked.
  useEffect(() => { void leagueSource.refresh(true); }, []);
  if (!data || !templates.data) return <Page title="Pairing"><Waiting error={error ?? templates.error} retry={() => { retry(); templates.retry(); }} /></Page>;
  const competition = data.competitions.find((one) => one.id === id);
  const night = data.nights.find(({ day, competitions }) => day >= data.today && competitions.includes(id));
  // Another answer to the poll starts the page again with the right ticks.
  return competition ? <Pairing key={night?.coming.join()} data={data} competition={competition} night={night} templates={templates.data.pairing} /> : <NotFound />;
}

function Pairing({ data, competition, night, templates }: { data: LeagueData; competition: Competition; night: ClubNight | undefined; templates: Templates['pairing'] }) {
  const usual = (Object.keys(TYPES) as PairingType[]).map((type) => ({ key: type, name: TYPES[type], type, weights: USUAL_WEIGHTS[type] }));
  const rules = [...usual, ...templates.map((template) => ({ ...template, key: String(template.id) }))];
  const [ruleKey, setRuleKey] = useState<string>(usual[0]?.key ?? '');
  const players = participants(data, competition.id);
  const [here, setHere] = useState(() => new Set(players.map((player) => player.id).filter((player) => night?.coming.includes(player))));
  const [round, setRound] = useState<Round | null>(null);
  const rule = rules.find(({ key }) => key === ruleKey);
  const teams = data.teamMatches.filter(({ playedOn }) => playedOn === night?.day);
  return (
    <Page title={`Pair the next round: ${shortName(competition)}`} actions={<Link className="button" to={`/competitions/${String(competition.id)}/`}>Back to the table</Link>} intro={competition.previousSeason === null ? 'No season before this one is set, so meetings of last season do not count.' : <>Last season: <CompetitionLink competition={data.competition(competition.previousSeason)} /></>}>
      <div className="filters">
        <label>Rules <select value={ruleKey} onChange={(event) => { setRuleKey(event.target.value); setRound(null); }}>{rules.map(({ key, name }) => <option key={key} value={key}>{name}</option>)}</select></label>
      </div>
      <section>
        <h2>Who is here? ({here.size})</h2>
        {night && <p className="notice info"><span>Everyone who said yes in <Link to={`/manage/polls/${String(night.poll)}/`}>the poll for {showDay(night.day)}</Link> is ticked. People who are away or in a team match are not.</span></p>}
        {teams.length > 0 && <><h3>Team matches that day</h3><TeamMatches matches={teams} /></>}
        {players.length === 0 && <p className="empty">Nobody takes part yet. <Link to={`/manage/competitions/${String(competition.id)}/entrants/`}>Choose the entrants</Link></p>}
        <ul className="picks">
          {players.map((player, i) => (
            <li key={player.id}>
              <label className="choice">
                <input type="checkbox" checked={here.has(player.id)} onChange={() => { setHere((now) => toggled(now, player.id)); setRound(null); }} />
                <span className="muted">{i + 1}</span> {fullName(player)}
              </label>
            </li>
          ))}
        </ul>
        <div className="actions">
          <button
            type="button" className="button primary" disabled={!rule || here.size < 2 || here.size > MOST_PLAYERS}
            onClick={() => { if (rule) setRound(proposeRound(data, competition, [...here], rule)); }}
          >Suggest the round</button>
          {here.size > MOST_PLAYERS && <span>At most {MOST_PLAYERS} players can be paired at once.</span>}
        </div>
      </section>
      {round && (
        <section>
          <h2>Suggested round</h2>
          <div className="table">
            <table>
              <thead><tr><th>Board</th><th>White</th><th>Black</th><th>Why</th></tr></thead>
              <tbody>
                {round.boards.map(({ white, black, reason }, i) => (
                  <tr key={white.id}><td>{i + 1}</td><td><PlayerLink player={white} /></td><td><PlayerLink player={black} /></td><td className="muted small">{reason}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
          {round.bye && <p><strong>{fullName(round.bye)}</strong> has no opponent. Enter the bye with the results.</p>}
          <SaveRound data={data} competition={competition} round={round} on={night?.day ?? data.today} />
        </section>
      )}
    </Page>
  );
}

/** Until it is saved, a suggestion is only on this page. */
function SaveRound({ data, competition, round, on }: { data: LeagueData; competition: Competition; round: Round; on: string }) {
  const navigate = useNavigate();
  const [number, setNumber] = useState(() => String(nextRound(data, competition.id)));
  const [day, setDay] = useState(on);
  const [state, setState] = useState<'ready' | 'saving' | { error: string }>('ready');
  const isGood = /^[1-9]\d{0,2}$/.test(number) && Number(number) <= 200 && isDay(day);
  const inRound = data.matches.filter((match) => match.competition === competition.id && match.round === Number(number));
  const save = async () => {
    setState('saving');
    const games = round.boards.map(({ white, black }) => ({ white: white.id, black: black.id }));
    const path = `/competitions/${String(competition.id)}`;
    try {
      await askAsEditor(`/edit${path}/fixtures`, { method: 'PUT', body: { round: Number(number), playedOn: day, games } });
      await leagueSource.refresh(true);
      await navigate(`${path}/`);
    } catch (error) {
      setState({ error: messageOf(error) });
    }
  };
  return (
    <>
      <p>Save these games to show them on the website. Each one gets a button to photograph its score sheet. After that the poll no longer changes them.</p>
      <div className="filters">
        <label>Round <input type="number" min={1} max={200} value={number} onChange={(event) => { setNumber(event.target.value); }} /></label>
        <label>Date <input type="date" value={day} onChange={(event) => { setDay(event.target.value); }} /></label>
        <button type="button" className="button primary" disabled={!isGood || state === 'saving'} onClick={() => { void save(); }}>{state === 'saving' ? 'Saving' : 'Save as fixtures'}</button>
      </div>
      {inRound.some(({ result }) => result !== 'UNPLAYED') && <p className="notice info">This round has results already. They stay, and these games are added.</p>}
      {inRound.some(({ result, fromEcf }) => result === 'UNPLAYED' && !fromEcf) && <p className="notice info">This round has fixtures already. Saving replaces them.</p>}
      {typeof state === 'object' && <p className="notice error" role="alert">{state.error}</p>}
    </>
  );
}
