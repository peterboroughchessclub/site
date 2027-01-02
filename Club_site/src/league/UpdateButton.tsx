import { useState } from 'react';
import { leagueSource, messageOf, ratingsSource } from '../app/service';
import { askAsEditor } from '../app/session';

interface Update {
  playersAdded?: number;
  gamesAdded?: number;
  resultsChanged?: number;
  byesCleared?: number;
  ratings?: number;
  teamMatches?: number;
}

/** Fetches a competition or a player from the ECF now, instead of when its turn comes. */
export function UpdateButton({ path, method = 'POST', onDone }: { path: string; method?: string; onDone?: () => void }) {
  const [state, setState] = useState<{ isBusy: boolean; text: string }>({ isBusy: false, text: '' });
  const update = async () => {
    setState({ isBusy: true, text: '' });
    let text: string;
    try {
      const done = await askAsEditor<Update>(path, { method });
      await Promise.all([leagueSource.refresh(true), ratingsSource.refresh(true)]);
      text = describe(done);
    } catch (error) {
      text = messageOf(error);
    }
    setState({ isBusy: false, text });
    onDone?.();
  };
  return (
    <>
      <button type="button" className="button" disabled={state.isBusy} onClick={() => { void update(); }}>{state.isBusy ? 'Asking the ECF…' : 'Update from the ECF'}</button>
      <span role="status" className="small">{state.text}</span>
    </>
  );
}

function describe({ playersAdded = 0, gamesAdded = 0, resultsChanged = 0, byesCleared = 0, ratings, teamMatches }: Update): string {
  if (ratings !== undefined) return `Done. ${String(ratings)} monthly ratings found.`;
  if (teamMatches !== undefined) return `Done. Matches to come: ${String(teamMatches)}.`;
  const parts = ([[gamesAdded, 'new games'], [resultsChanged, 'changed results'], [playersAdded, 'new players'], [byesCleared, 'byes removed']] as const)
    .filter(([count]) => count > 0)
    .map(([count, what]) => `${what}: ${String(count)}`);
  return parts.length ? `Done. ${parts.join(', ')}.` : 'Done. Nothing new.';
}
