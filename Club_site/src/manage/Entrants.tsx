import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { NotFound, Page, Waiting } from '../app/Page';
import { leagueSource, messageOf } from '../app/service';
import { askAsEditor } from '../app/session';
import { byName } from '../core/ratings';
import type { Competition } from '../core/types';
import { useLeague, type LeagueData } from '../league/data';
import { fullName, shortName } from '../league/names';
import { useUnsaved } from './RecordForm';

export function EntrantsPage() {
  const id = Number(useParams().id);
  const { data, error, retry } = useLeague();
  if (!data) return <Page title="Entrants"><Waiting error={error} retry={retry} /></Page>;
  const competition = data.competitions.find((one) => one.id === id);
  return competition ? <Entrants data={data} competition={competition} /> : <NotFound />;
}

function Entrants({ data, competition }: { data: LeagueData; competition: Competition }) {
  const navigate = useNavigate();
  const here = ({ competition: one }: { competition: number }) => one === competition.id;
  const before = new Set(data.entrants.filter(here).map(({ player }) => player));
  const [chosen, setChosen] = useState(before);
  const [state, setState] = useState<'ready' | 'saving' | { error: string }>('ready');
  useUnsaved(state !== 'saving' && (chosen.size !== before.size || [...chosen].some((id) => !before.has(id))));
  // Someone with a game is in the table, whether entered or not.
  const playing = new Set(data.matches.filter(here).flatMap(({ white, black }) => [white, black]));
  const save = async () => {
    setState('saving');
    try {
      await askAsEditor(`/edit/competitions/${String(competition.id)}/entrants`, { method: 'PUT', body: { players: [...chosen] } });
      await leagueSource.refresh(true);
      await navigate(`/competitions/${String(competition.id)}/`);
    } catch (error) {
      setState({ error: messageOf(error) });
    }
  };
  return (
    <Page title={`Entrants: ${shortName(competition)}`} actions={<Link className="button" to={`/competitions/${String(competition.id)}/`}>Back to the table</Link>} intro="Tick who takes part. They are then in the table and can be paired before their first game.">
      <ul className="picks">
        {data.players.filter(({ isActive }) => isActive === 1).sort(byName).map((player) => (
          <li key={player.id}>
            <label className="choice">
              <input
                type="checkbox" checked={chosen.has(player.id) || playing.has(player.id)} disabled={playing.has(player.id)}
                onChange={() => { setChosen((now) => toggled(now, player.id)); }}
              />
              {fullName(player)}{playing.has(player.id) && <span className="muted small"> has a game</span>}
            </label>
          </li>
        ))}
      </ul>
      <div className="save-bar">
        <button type="button" className="button primary" disabled={state === 'saving'} onClick={() => { void save(); }}>Save</button>
        {typeof state === 'object' && <span className="notice error" role="alert">{state.error}</span>}
      </div>
    </Page>
  );
}

export function toggled(set: Set<number>, id: number): Set<number> {
  const next = new Set(set);
  if (!next.delete(id)) next.add(id);
  return next;
}
