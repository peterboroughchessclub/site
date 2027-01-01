import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { NotFound, Page, Waiting } from '../app/Page';
import { leagueSource, messageOf } from '../app/service';
import { askAsEditor } from '../app/session';
import { participants } from '../core/standings';
import { SPECIAL_POINTS, type Competition, type Match, type Result, type SpecialKind } from '../core/types';
import { SPECIALS } from '../league/CompetitionPage';
import { useLeague, type LeagueData } from '../league/data';
import { fullName, PlayerLink, shortName, showPoints, showResult } from '../league/names';
import { useUnsaved } from './RecordForm';

export function ResultsPage() {
  const id = Number(useParams().id);
  const { data, error, retry } = useLeague();
  if (!data) return <Page title="Results"><Waiting error={error} retry={retry} /></Page>;
  const competition = data.competitions.find((one) => one.id === id);
  return competition ? <Results data={data} competition={competition} /> : <NotFound />;
}

/** What was changed and not saved yet, in all rounds. Only this is sent, so two people can work at the same time. */
interface Changes {
  results: Record<number, Result>;
  dates: Record<number, string>;
  /** By `player/round`. */
  byes: Record<string, SpecialKind | ''>;
}
const NOTHING: Changes = { results: {}, dates: {}, byes: {} };

function Results({ data, competition }: { data: LeagueData; competition: Competition }) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [changes, setChanges] = useState(NOTHING);
  const [state, setState] = useState<'ready' | 'saving' | { error: string }>('ready');
  const isChanged = Object.values(changes).some((part) => Object.keys(part).length > 0);
  useUnsaved(isChanged && state !== 'saving');

  const matches = data.matches.filter((match) => match.competition === competition.id);
  const specials = data.specials.filter((special) => special.competition === competition.id);
  const last = Math.max(0, ...matches.map(({ round }) => round ?? 0), ...specials.map(({ round }) => round));
  const hasLoose = matches.some(({ round }) => round === null);
  // The next round too, because byes are often known before it.
  const rounds = [...Array.from({ length: last + 1 }, (_, i) => i + 1), ...(hasLoose ? [null] : [])];
  const asked = params.get('round');
  const round = asked === 'none' && hasLoose ? null : rounds.includes(Number(asked)) ? Number(asked) : Math.max(1, last);
  const games = matches.filter((match) => match.round === round).sort((a, b) => (a.board ?? 0) - (b.board ?? 0) || a.id - b.id);

  const resultOf = (match: Match) => changes.results[match.id] ?? match.result;
  const playing = new Set(games.filter((match) => resultOf(match) !== 'UNPLAYED').flatMap(({ white, black }) => [white, black]));
  const resting = round === null ? [] : participants(data, competition.id).filter(({ id }) => !playing.has(id));
  const change = <K extends keyof Changes>(part: K, entries: Changes[K]) => {
    setState('ready');
    setChanges((now) => ({ ...now, [part]: { ...now[part], ...entries } }));
  };

  const save = async () => {
    setState('saving');
    const path = `/edit/competitions/${String(competition.id)}`;
    const results = Object.entries(changes.results).map(([id, result]) => ({ id: Number(id), result }));
    const byes = Object.entries(changes.byes).map(([key, kind]) => {
      const [player, bye] = key.split('/').map(Number);
      return { player, round: bye, kind: kind || null };
    });
    const dates = Object.entries(changes.dates).map(([id, day]) => ({ id: Number(id), playedOn: day || null }));
    try {
      if (results.length || byes.length) await askAsEditor(`${path}/grid`, { method: 'PUT', body: { games: results, specials: byes } });
      if (dates.length) await askAsEditor(`${path}/dates`, { method: 'PUT', body: { games: dates } });
      await leagueSource.refresh(true);
      await navigate(`/competitions/${String(competition.id)}/`);
    } catch (error) {
      setState({ error: messageOf(error) });
    }
  };

  const label = round === null ? 'Games without a round' : `Round ${String(round)}`;
  const addGame = `/manage/matches/new/?competition=${String(competition.id)}${round === null ? '' : `&round=${String(round)}`}`;
  return (
    <Page title={`Results: ${shortName(competition)}`} actions={<Link className="button" to={`/competitions/${String(competition.id)}/`}>Back to the table</Link>} intro="Choose a round, and fill in what happened. Everything is saved together at the end.">
      <div className="filters">
        <label>Show <select value={round ?? 'none'} onChange={(event) => { setParams({ round: event.target.value }, { replace: true }); }}>
          {rounds.map((one) => <option key={one} value={one ?? 'none'}>{one === null ? 'Games without a round' : `Round ${String(one)}${one > last ? ' (new)' : ''}`}</option>)}
        </select></label>
        {games.length > 0 && (
          <label>Date for all its games <input
            type="date"
            value={sameDate(games.map((match) => changes.dates[match.id] ?? match.playedOn ?? ''))}
            onChange={(event) => { change('dates', Object.fromEntries(games.map(({ id }) => [id, event.target.value]))); }}
          /></label>
        )}
      </div>

      <section>
        <h2>{label}: games</h2>
        {games.length === 0 && <p className="muted">No games in this round yet.</p>}
        <ul className="rows">
          {games.map((match) => {
            const names = `${fullName(data.player(match.white))} v ${fullName(data.player(match.black))}`;
            return (
              <li key={match.id}>
                <span>{names}</span>
                {match.fromEcf ? <span><strong>{showResult(match)}</strong> <span className="badge" title="This result can only change through an update from the ECF.">From the ECF</span></span> : (
                  <select aria-label={`Result of ${names}`} value={resultOf(match)} onChange={(event) => { change('results', { [match.id]: event.target.value as Result }); }}>
                    <option value="UNPLAYED">Not played yet</option>
                    <option value="1-0">1–0, White won</option>
                    <option value="0.5-0.5">½–½, a draw</option>
                    <option value="0-1">0–1, Black won</option>
                  </select>
                )}
                <input type="date" aria-label={`Date of ${names}`} value={changes.dates[match.id] ?? match.playedOn ?? ''} onChange={(event) => { change('dates', { [match.id]: event.target.value }); }} />
              </li>
            );
          })}
        </ul>
        <p><Link to={addGame}>Add a game by hand</Link></p>
      </section>

      {resting.length > 0 && (
        <section>
          <h2>{label}: without a game</h2>
          <p className="muted">Who was not there and gets nothing stays empty.</p>
          <ul className="rows two-wide">
            {resting.map((player) => {
              const key = `${String(player.id)}/${String(round)}`;
              const stored = specials.find((special) => special.player === player.id && special.round === round)?.kind ?? '';
              return (
                <li key={player.id}>
                  <PlayerLink player={player} />
                  <select aria-label={`What ${fullName(player)} gets`} value={changes.byes[key] ?? stored} onChange={(event) => { change('byes', { [key]: event.target.value as SpecialKind | '' }); }}>
                    <option value="">–</option>
                    {(Object.keys(SPECIALS) as SpecialKind[]).map((kind) => <option key={kind} value={kind}>{kind}: {SPECIALS[kind]} ({showPoints(SPECIAL_POINTS[kind])})</option>)}
                  </select>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <div className="save-bar">
        <button type="button" className="button primary" disabled={!isChanged || state === 'saving'} onClick={() => { void save(); }}>{state === 'saving' ? 'Wait…' : 'Save everything'}</button>
        {isChanged && <button type="button" className="button" onClick={() => { setChanges(NOTHING); setState('ready'); }}>Undo my changes</button>}
        {typeof state === 'object' && <span className="notice error" role="alert">{state.error}</span>}
      </div>
    </Page>
  );
}

/** The date all games have, or nothing if they differ. */
const sameDate = ([first = '', ...others]: string[]) => (others.every((day) => day === first) ? first : '');
