import { addDays, readDay } from './days';
import { EcfError } from './ecf';
import type { TeamMatch } from './types';

/**
 * The ECF's league website has an address for programs, described at https://lms.englishchess.org.uk/lms/node/34. It
 * needs no key. The club's code there gives its matches in all leagues, whatever the organisation.
 */
export const TEAM_MATCHES_URL = 'https://lms.englishchess.org.uk/lms/lmsrest/league/club';
export const TEAM_MATCHES_BODY = JSON.stringify({ org: '1230', name: '9HAE' });

/** The same for people. */
export const TEAM_MATCHES_PAGE = 'https://lms.englishchess.org.uk/lms/club/1725/fixtures';

/** What stands behind a team's name there: its division. As in Peterborough A 1, Ely 3N and Cambridge FKO. */
const DIVISION = /\s+(\d[A-Z]?|F\d|FKO)$/;
const COLUMNS = ['Home Team', 'Away Team', 'Date', 'Time', 'Event'];

export const upcoming = (matches: TeamMatch[], today: string) =>
  matches.filter(({ playedOn }) => playedOn >= today).sort((a, b) => a.playedOn.localeCompare(b.playedOn) || (a.startsAt ?? '').localeCompare(b.startsAt ?? ''));

/** The matches from today on. Leagues put matches without a date far into the future; those are left out. */
export function readTeamMatches(answer: string, today: string): Omit<TeamMatch, 'id' | 'fromEcf'>[] {
  const lists = parse(answer);
  const rows = lists.flatMap(({ header = [], data = [] }) => {
    const places = COLUMNS.map((name) => header.indexOf(name));
    if (places.includes(-1)) throw new EcfError('The ECF’s list of team matches has changed');
    return data.map((row) => places.map((place) => (row[place] ?? '').trim()));
  });
  // Rather an old list than none.
  if (rows.length === 0) throw new EcfError('The ECF shows no team matches');
  const found = rows.flatMap(([home = '', away = '', date = '', time = '', competition = '']) => {
    // `Thu 14 Jan 27`
    const playedOn = readDay(date.replace(/^\w+ /, '').replace(/ (\d\d)$/, ' 20$1'));
    if (!home || !away || !playedOn || playedOn < today || playedOn > addDays(today, 365)) return [];
    const startsAt = /^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? time : null;
    return [{ competition, home: home.replace(DIVISION, ''), away: away.replace(DIVISION, ''), playedOn, startsAt, venue: '' }];
  });
  return [...new Map(found.map((match) => [JSON.stringify(match), match])).values()];
}

function parse(answer: string): { header?: string[]; data?: string[][] }[] {
  try {
    const lists: unknown = JSON.parse(answer);
    if (Array.isArray(lists)) return lists as { header?: string[]; data?: string[][] }[];
  } catch {
    // Refused below.
  }
  throw new EcfError('The ECF’s list of team matches cannot be read');
}
