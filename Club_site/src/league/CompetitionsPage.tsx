import { Link } from 'react-router';
import { Page, Waiting } from '../app/Page';
import { useSession } from '../app/session';
import { showDay } from '../core/days';
import type { Competition } from '../core/types';
import { useLeague, type LeagueData } from './data';
import { Choice, SortHeader, sorted, useListAddress } from './list';
import { CompetitionLink, KINDS, TIME_CONTROLS } from './names';

export function CompetitionsPage() {
  const { data, error, retry } = useLeague();
  const session = useSession();
  return (
    <Page title="Competitions" intro="Leagues and tournaments run by the club." actions={session && <Link className="button" to="/manage/competitions/new/">New competition</Link>}>
      {data ? <Competitions data={data} /> : <Waiting error={error} retry={retry} />}
    </Page>
  );
}

/** Running ones first, then the newest. */
export const usualOrder = (a: Competition, b: Competition) =>
  b.isActive - a.isActive || (b.startDate ?? '').localeCompare(a.startDate ?? '') || a.name.localeCompare(b.name);

function Competitions({ data }: { data: LeagueData }) {
  const address = useListAddress();
  const [status, kind] = [address.get('status'), address.get('kind')];
  const counts = Map.groupBy(data.matches, ({ competition }) => competition);
  const count = ({ id }: Competition) => counts.get(id)?.length ?? 0;
  const list = data.competitions
    .filter((competition) => (!kind || competition.kind === kind) && (!status || competition.isActive === (status === 'current' ? 1 : 0)))
    .sort(usualOrder);
  const shown = sorted(list, address, {
    name: ({ name }) => name.toLowerCase(), kind: (c) => c.kind, season: (c) => c.season || null, date: (c) => c.startDate, matches: count,
  });
  return (
    <>
      <div className="filters">
        <Choice address={address} name="status" label="Status" options={[['', 'Running and finished'], ['current', 'Running'], ['finished', 'Finished']]} />
        <Choice address={address} name="kind" label="Type" options={[['', 'All types'], ...Object.entries(KINDS)]} />
      </div>
      {shown.length === 0 ? <p className="empty">No competitions like that.</p> : (
        <div className="table">
          <table>
            <thead>
              <tr>
                <SortHeader address={address} name="name">Name</SortHeader>
                <SortHeader address={address} name="kind">Type</SortHeader>
                <SortHeader address={address} name="season">Season</SortHeader>
                <SortHeader address={address} name="date">Dates</SortHeader>
                <SortHeader address={address} name="matches" className="number">Matches</SortHeader>
              </tr>
            </thead>
            <tbody>
              {shown.map((competition) => (
                <tr key={competition.id}>
                  <td><CompetitionLink competition={competition} />{competition.isActive === 1 && <> <span className="badge good">Running</span></>}</td>
                  <td>{KINDS[competition.kind]}, {TIME_CONTROLS[competition.timeControl].toLowerCase()}</td>
                  <td>{competition.season || '–'}</td>
                  <td className="muted">{showPeriod(competition)}</td>
                  <td className="number">{count(competition)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

export function showPeriod({ startDate, endDate }: Competition): string {
  if (!startDate) return endDate ? `until ${showDay(endDate)}` : '–';
  return endDate ? `${showDay(startDate)} to ${showDay(endDate)}` : `from ${showDay(startDate)}`;
}
