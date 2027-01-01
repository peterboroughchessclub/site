import { Link } from 'react-router';
import { profileUrl } from '../core/ecf';
import type { Competition, Kind, Match, Player, TimeControl } from '../core/types';

export const KINDS: Record<Kind, string> = { LEAGUE: 'League', TOURNAMENT: 'Tournament' };
export const TIME_CONTROLS: Record<TimeControl, string> = { CLASSICAL: 'Classical', RAPID: 'Rapid', BLITZ: 'Blitz', BULLET: 'Bullet' };

/** On the club's own website its name in front of every league is only in the way. */
export const shortName = ({ name }: Competition) => name.replace(/^Peterborough Chess Club (?=.)/, '');
export const fullName = ({ firstName, lastName }: Player) => `${firstName} ${lastName}`.trim();
export const withSeason = (competition: Competition) => {
  const [name, { season }] = [shortName(competition), competition];
  // 2025/26 is in the name as 25/26.
  return season && !name.includes(season.slice(-5)) ? `${name} (${season})` : name;
};
/** 2.5 as 2½. */
export const showPoints = (points: number) => (points % 1 ? `${points > 1 ? String(Math.floor(points)) : ''}½` : String(points));
export const showResult = ({ result }: Match) => ({ '1-0': '1–0', '0-1': '0–1', '0.5-0.5': '½–½', UNPLAYED: 'To play' })[result];

export function PlayerLink({ player }: { player: Player }) {
  return <Link to={`/players/${String(player.id)}/`}>{fullName(player)}</Link>;
}

export function CompetitionLink({ competition }: { competition: Competition }) {
  return <Link to={`/competitions/${String(competition.id)}/`}>{shortName(competition)}</Link>;
}

export function EcfLink({ code, text = code }: { code: string; text?: string }) {
  return <a href={profileUrl(code)}>{text}</a>;
}
