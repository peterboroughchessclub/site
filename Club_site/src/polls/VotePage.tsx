import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useLocation } from 'react-router';
import { Page, Waiting } from '../app/Page';
import { ask, leagueSource, messageOf } from '../app/service';
import { roundsSoFar } from '../core/club-night';
import type { PollView } from '../core/types';
import { useLeague } from '../league/data';
import { SoFar } from '../league/Fixtures';
import { fullName } from '../league/names';
import { TeamMatches } from '../league/TeamMatches';
import { deviceKey, rememberName, rememberedName } from './device';

/** The poll's key is after the # in the link, a part that browsers never send along with a page request. */
export function VotePage() {
  const token = useLocation().hash.slice(1);
  return <Poll key={token} token={token} />;
}

function Poll({ token }: { token: string }) {
  const [poll, setPoll] = useState<PollView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const league = useLeague();
  const { data } = league;
  const rounds = useMemo(() => (data ? roundsSoFar(data, data.today) : []).filter(({ day }) => day === poll?.day), [data, poll?.day]);
  useEffect(() => {
    if (!token) return;
    let isHere = true;
    ask<PollView>(`/vote/${encodeURIComponent(token)}`, { headers: { 'Device-Key': deviceKey() } }).then(
      (found) => { if (isHere) setPoll(found); },
      (problem: unknown) => { if (isHere) setError(messageOf(problem)); },
    );
    return () => { isHere = false; };
  }, [token, tries]);
  if (!token) return <Page title="Vote" intro="This link is not complete. Ask for the whole link of the poll.">{null}</Page>;
  // Without the players a name can still be typed.
  if (!poll || (!data && !league.error)) return <Page title="Vote"><Waiting error={error} retry={() => { setError(null); setTries(tries + 1); }} /></Page>;
  const teams = data?.teamMatches.filter(({ playedOn }) => playedOn === poll.day) ?? [];
  const players = data?.players.filter(({ isActive }) => isActive === 1).map(fullName).sort((a, b) => a.localeCompare(b)) ?? [];
  return (
    <Page title={poll.title} intro="Pick your name and an answer. You can change it at any time.">
      <div className="narrow stack">
        {teams.length > 0 && <section><h2>Team matches that day</h2><TeamMatches matches={teams} /></section>}
        {poll.isOpen ? <VoteForm token={token} poll={poll} players={players} onVoted={setPoll} /> : <p className="notice info">This poll is closed.</p>}
        {data && rounds.length > 0 && <section><h2>Fixtures</h2><SoFar data={data} rounds={rounds} /></section>}
        <Answers poll={poll} />
      </div>
    </Page>
  );
}

type Target = number | 'own' | 'someone else';

function VoteForm({ token, poll, players, onVoted }: { token: string; poll: PollView; players: string[]; onVoted: (poll: PollView) => void }) {
  const mine = poll.mine.flatMap((id) => poll.votes.find((vote) => vote.id === id) ?? []);
  const [target, setTarget] = useState<Target>('own');
  const editing = target === 'someone else' ? undefined : target === 'own' ? mine[0] : mine.find(({ id }) => id === target);
  return (
    <>
      {mine.length > 0 && (
        <section className="card">
          <h2>Answered from this phone or computer</h2>
          <ul className="plain-list">
            {mine.map((vote) => (
              <li key={vote.id}>
                {vote.name}: <strong>{poll.options[vote.choice]}</strong>{' '}
                {vote === editing ? <span className="muted">(changing below)</span> : (
                  <button type="button" className="link" onClick={() => { setTarget(vote.id); }}>Change</button>
                )}
              </li>
            ))}
          </ul>
          {target !== 'someone else' && (
            <button type="button" className="link" onClick={() => { setTarget('someone else'); }}>Answer for someone else too</button>
          )}
        </section>
      )}
      <Fields
        // Another vote to change is another form.
        key={editing?.id ?? target}
        poll={poll}
        players={players}
        name={editing?.name ?? (target === 'own' ? rememberedName() : '')}
        choice={editing?.choice ?? null}
        isForOther={target === 'someone else'}
        send={async (name, choice) => {
          const body = { name, choice, device: deviceKey(), ...(target === 'own' ? {} : { vote: editing?.id ?? null }) };
          const after = await ask<PollView>(`/vote/${encodeURIComponent(token)}`, { method: 'PUT', body });
          const own = after.votes.find(({ id }) => id === after.mine[0]);
          if (own) rememberName(own.name);
          onVoted(after);
          // The answer may have changed the fixtures.
          void leagueSource.refresh(true);
          setTarget('own');
        }}
      />
    </>
  );
}

interface FieldsProps {
  poll: PollView;
  players: string[];
  name: string;
  choice: number | null;
  isForOther: boolean;
  send: (name: string, choice: number) => Promise<void>;
}

function Fields({ poll, players, name: nameBefore, choice: choiceBefore, isForOther, send }: FieldsProps) {
  const [name, setName] = useState(nameBefore);
  const [choice, setChoice] = useState(choiceBefore);
  const [state, setState] = useState<'ready' | 'sending' | 'sent' | { error: string }>('ready');
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (choice === null) return;
    setState('sending');
    try {
      await send(name.trim(), choice);
      setState('sent');
    } catch (error) {
      setState({ error: messageOf(error) });
    }
  };
  return (
    <form className="card stack" onSubmit={(event) => { void submit(event); }}>
      <NameField label={isForOther ? 'Their name' : 'Your name'} players={players} name={name} onChange={setName} />
      <fieldset>
        <legend>{isForOther ? 'Their answer' : 'Your answer'}</legend>
        {poll.options.map((option, i) => (
          <label key={option} className="choice">
            <input type="radio" name="choice" required checked={choice === i} onChange={() => { setChoice(i); }} />
            {option}
          </label>
        ))}
      </fieldset>
      <button type="submit" className="button primary" disabled={state === 'sending'}>{choiceBefore === null ? 'Vote' : 'Change my vote'}</button>
      <p role="status">{state === 'sent' && 'Thanks, your vote has been saved.'}</p>
      {typeof state === 'object' && <p className="notice error" role="alert">{state.error}</p>}
    </form>
  );
}

const NOT_LISTED = 'not listed';

/** Names from the list lead to a game. Someone new can still type theirs. */
function NameField({ label, players, name, onChange }: { label: string; players: string[]; name: string; onChange: (name: string) => void }) {
  const [isTyped, setIsTyped] = useState(players.length === 0 || (name !== '' && !players.includes(name)));
  const choose = (value: string) => {
    setIsTyped(value === NOT_LISTED);
    onChange(value === NOT_LISTED ? '' : value);
  };
  return (
    <>
      <label className="field">
        {label}
        {isTyped ? <input value={name} maxLength={100} required autoComplete="name" onChange={(event) => { onChange(event.target.value); }} /> : (
          <select value={name} required onChange={(event) => { choose(event.target.value); }}>
            <option value="">Choose…</option>
            {players.map((player) => <option key={player}>{player}</option>)}
            <option value={NOT_LISTED}>Not in this list</option>
          </select>
        )}
      </label>
      {isTyped && players.length > 0 && <button type="button" className="link" onClick={() => { choose(''); }}>Choose from the list</button>}
    </>
  );
}

function Answers({ poll: { options, votes } }: { poll: PollView }) {
  return (
    <section>
      <h2>Who’s said what</h2>
      {votes.length === 0 ? <p className="empty">No votes yet. Be the first.</p> : (
        <dl className="answers">
          {options.map((option, i) => {
            const names = votes.filter(({ choice }) => choice === i).map(({ name }) => name);
            return (
              <div key={option}>
                <dt>{option} <span className="badge">{names.length}</span></dt>
                <dd>{names.join(', ') || '–'}</dd>
              </div>
            );
          })}
        </dl>
      )}
    </section>
  );
}
