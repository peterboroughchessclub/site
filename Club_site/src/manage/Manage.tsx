import type { ReactNode } from 'react';
import { Link, Navigate, Route, Routes } from 'react-router';
import { NotFound, Page, Waiting } from '../app/Page';
import { useAnswer } from '../app/service';
import { askAsEditor, signOut, useSession } from '../app/session';
import { showDay } from '../core/days';
import type { PrivatePlayer } from '../core/types';
import { Accounts, ChangePassword, NewAccount, ResetPassword } from './Accounts';
import { EntrantsPage } from './Entrants';
import { EditCompetition, EditMatch, EditPlayer } from './LeagueForms';
import { EditNews, NewsToEdit } from './News';
import { PairingPage } from './Pairing';
import { EditPairingTemplate, PairingTemplates } from './PairingTemplates';
import { EditPollTemplate, NewPoll, PollDetails, Polls } from './Polls';
import { ResultsPage } from './Results';
import { SignIn } from './SignIn';

/** Everything for people who signed in. Who is allowed what is decided by the service, not here. */
export default function Manage() {
  const session = useSession();
  // When a sign-in ends, only this address asks for a new one. The others keep what was typed.
  if (!session) return <SignIn />;
  return (
    <Routes>
      <Route index element={<Overview />} />
      <Route path="sign-in" element={session.isOver ? <SignIn /> : <Navigate to="/manage/" replace />} />
      <Route path="password" element={<ChangePassword />} />
      <Route path="players/:id" element={<EditPlayer />} />
      <Route path="competitions/:id" element={<EditCompetition />} />
      <Route path="competitions/:id/results" element={<ResultsPage />} />
      <Route path="competitions/:id/entrants" element={<EntrantsPage />} />
      <Route path="competitions/:id/pairing" element={<PairingPage />} />
      <Route path="matches/:id" element={<EditMatch />} />
      <Route path="news" element={<NewsToEdit />} />
      <Route path="news/:id" element={<EditNews />} />
      <Route path="polls" element={<Polls />} />
      <Route path="polls/new" element={<NewPoll />} />
      <Route path="polls/:id" element={<PollDetails />} />
      <Route path="poll-templates/:id" element={<EditPollTemplate />} />
      <Route path="pairing" element={<PairingTemplates />} />
      <Route path="pairing/:id" element={<EditPairingTemplate />} />
      <Route path="accounts" element={<Accounts />} />
      <Route path="accounts/new" element={<NewAccount />} />
      <Route path="accounts/:id" element={<ResetPassword />} />
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}

function Overview() {
  const session = useSession();
  return (
    <Page
      title="Manage" intro={`You are signed in as ${session?.user.name ?? ''}.`}
      actions={<><Link className="button" to="/manage/password/">Change my password</Link><button type="button" className="button" onClick={() => { void signOut().catch(() => undefined); }}>Sign out</button></>}
    >
      <div className="tiles">
        <Tile to="/competitions/?status=current" title="Results">Open a competition to fill in results, byes and dates, or to pair the next round.</Tile>
        <Tile to="/manage/news/" title="News">Write a post, or change one.</Tile>
        <Tile to="/manage/polls/" title="Polls">Ask who is coming, with a link for the group chat.</Tile>
        <Tile to="/manage/players/new/" title="New player">The ECF update adds players by itself. This is for someone without games yet.</Tile>
        <Tile to="/manage/competitions/new/" title="New competition">For example next season’s division.</Tile>
      </div>
      <EcfProblems />
    </Page>
  );
}

const Tile = ({ to, title, children }: { to: string; title: string; children: ReactNode }) => (
  <Link to={to} className="card tile"><strong>{title}</strong><span>{children}</span></Link>
);

function EcfProblems() {
  const { data, error, retry } = useAnswer<PrivatePlayer[]>(askAsEditor, '/edit/players');
  const coded = data?.filter(({ ecfCode, isActive }) => ecfCode && isActive) ?? [];
  const last = coded.map(({ ecfFetchedAt }) => ecfFetchedAt ?? '').sort().at(-1);
  const failed = coded.filter(({ ecfProblem }) => ecfProblem);
  return (
    <section>
      <h2>Updates from the ECF</h2>
      <p>Results, ratings and memberships come from the ECF website by themselves, a little every quarter of an hour. Results are looked up daily, and players who play weekly. To have something at once, use “Update from the ECF” on the competition, or on the player’s edit page.</p>
      {!data && <Waiting error={error} retry={retry} />}
      {data && <p className="muted">{last ? `The last player was updated on ${showDay(last.slice(0, 10))}.` : 'No player has been updated yet.'}</p>}
      {failed.length > 0 && (
        <ul>{failed.map((player) => <li key={player.id}><Link to={`/manage/players/${String(player.id)}/`}>{player.firstName} {player.lastName}</Link>: {player.ecfProblem}</li>)}</ul>
      )}
    </section>
  );
}
