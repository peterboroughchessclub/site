import { Link } from 'react-router';
import { Page, Waiting } from '../app/Page';
import { useSession } from '../app/session';
import { showDay } from '../core/days';
import { byName, division, isPlaying, lastLeagueGames, membership, ratingOn } from '../core/ratings';
import type { Player } from '../core/types';
import { useLeague, type LeagueData } from './data';
import { Choice, pageOf, Pages, SortHeader, sorted, useListAddress } from './list';
import { EcfLink, fullName, PlayerLink } from './names';

export function PlayersPage() {
  const { data, error, retry } = useLeague();
  const session = useSession();
  return (
    <Page title="Players" intro="A player is active after a league game in the last 12 months." actions={session && <Link className="button" to="/manage/players/new/">New player</Link>}>
      {data ? <Players data={data} /> : <Waiting error={error} retry={retry} />}
    </Page>
  );
}

function Players({ data }: { data: LeagueData }) {
  const address = useListAddress();
  const search = address.get('q').trim().toLowerCase();
  const [status, member] = [address.get('status') || 'active', address.get('membership')];
  const lastGames = lastLeagueGames(data);
  const rows = data.players.map((player) => {
    const last = lastGames.get(player.id);
    return {
      player,
      lastGame: last?.playedOn ?? null,
      division: last ? division(data.competition(last.competition)) : null,
      rating: ratingOn(data.ratings, player.id, data.today, 'STANDARD'),
      isPlaying: isPlaying(player, last, data.today),
      membership: membership(player, data.today),
    };
  });
  const lapsed = rows.filter((row) => row.isPlaying && row.membership === 'lapsed').length;
  const list = rows
    .filter((row) => status === 'all' || row.isPlaying === (status === 'active'))
    .filter((row) => !member || row.membership === member)
    .filter(({ player }) => !search || fullName(player).toLowerCase().includes(search) || player.ecfCode?.toLowerCase().includes(search))
    .sort((a, b) => byName(a.player, b.player));
  const { shown, page, count } = pageOf(sorted(list, address, {
    name: ({ player }) => `${player.lastName} ${player.firstName}`.toLowerCase(),
    code: ({ player }) => player.ecfCode,
    rating: (row) => row.rating,
    membership: ({ player }) => player.memberExpires,
    lastgame: (row) => row.lastGame,
  }), address);
  return (
    <>
      <div className="filters">
        <input type="search" aria-label="Name or ECF code" placeholder="Name or ECF code" value={address.get('q')} onChange={(event) => { address.set({ q: event.target.value }); }} />
        <Choice address={address} name="status" label="Status" options={[['', 'Active'], ['inactive', 'Not active'], ['all', 'All players']]} />
        <Choice
          address={address} name="membership" label="ECF membership"
          options={[['', 'Any membership'], ['lapsed', 'ECF expired'], ['expiring', 'ECF expiring soon'], ['current', 'ECF current'], ['unknown', 'Not known']]}
        />
        <span className="muted">{list.length} {list.length === 1 ? 'player' : 'players'}</span>
      </div>
      {lapsed > 0 && member !== 'lapsed' && (
        <div className="notice info">
          <span>The ECF membership of {lapsed} active {lapsed === 1 ? 'player' : 'players'} has expired.</span>
          <button type="button" className="button" onClick={() => { address.set({ q: '', status: '', membership: 'lapsed' }); }}>Show them</button>
        </div>
      )}
      {shown.length === 0 ? <p className="empty">No players like that.</p> : (
        <div className="table">
          <table>
            <thead>
              <tr>
                <SortHeader address={address} name="name">Name</SortHeader>
                <SortHeader address={address} name="rating" className="number">Rating</SortHeader>
                <th>Division</th>
                <SortHeader address={address} name="lastgame">Last league game</SortHeader>
                <SortHeader address={address} name="membership">ECF membership</SortHeader>
                <SortHeader address={address} name="code">ECF</SortHeader>
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => (
                <tr key={row.player.id}>
                  <td><PlayerLink player={row.player} />{row.player.isActive === 0 && <> <span className="badge">Former</span></>}</td>
                  <td className="number">{row.rating ?? '–'}</td>
                  <td>{row.division ?? '–'}</td>
                  <td className="muted">{row.lastGame ? showDay(row.lastGame) : '–'}</td>
                  <td><Membership player={row.player} today={data.today} /></td>
                  <td>{row.player.ecfCode ? <EcfLink code={row.player.ecfCode} /> : '–'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pages address={address} page={page} count={count} />
    </>
  );
}

const BADGES = { current: 'badge good', expiring: 'badge warn', lapsed: 'badge bad', unknown: 'badge' };

export function Membership({ player, today }: { player: Player; today: string }) {
  const state = membership(player, today);
  if (!player.memberExpires) return <span className="muted">–</span>;
  return (
    <>
      <span className={BADGES[state]}>{player.memberClass || 'ECF'}</span>{' '}
      <span className="muted">{state === 'lapsed' ? 'expired' : 'until'} {showDay(player.memberExpires, 'month')}</span>
    </>
  );
}
