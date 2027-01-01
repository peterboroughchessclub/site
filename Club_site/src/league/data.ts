import { useMemo } from 'react';
import { leagueSource, ratingsSource, useSource } from '../app/service';
import { today } from '../core/days';
import type { Competition, League, Player, Ratings } from '../core/types';

export interface LeagueData extends League {
  ratings: Ratings;
  /** At the club. */
  today: string;
  player: (id: number) => Player;
  competition: (id: number) => Competition;
}

/** The whole league, with quick ways to find things in it. It is small enough to send at once. */
export function useLeague(): { data: LeagueData | null; error: string | null; retry: () => void } {
  const league = useSource(leagueSource);
  const ratings = useSource(ratingsSource);
  const data = useMemo(() => {
    if (!league.data || !ratings.data) return null;
    const players = new Map(league.data.players.map((player) => [player.id, player]));
    const competitions = new Map(league.data.competitions.map((competition) => [competition.id, competition]));
    return { ...league.data, ratings: ratings.data, today: today(), player: finder(players), competition: finder(competitions) };
  }, [league.data, ratings.data]);
  return { data, error: league.error ?? ratings.error, retry: () => { league.retry(); ratings.retry(); } };
}

/** The database makes sure that everything a match refers to exists. */
function finder<T>(things: Map<number, T>): (id: number) => T {
  return (id) => {
    const found = things.get(id);
    if (!found) throw new Error(`Number ${String(id)} is missing in the league's data`);
    return found;
  };
}
