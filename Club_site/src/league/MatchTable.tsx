import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { showDay } from '../core/days';
import { ratingKind, ratingOn } from '../core/ratings';
import type { Match } from '../core/types';
import type { LeagueData } from './data';
import { CompetitionLink, PlayerLink, showResult } from './names';

interface MatchTableProps {
  data: LeagueData;
  matches: Match[];
  /** What the second column says: a match list of one competition needs no competition. */
  second: 'competition' | 'round';
  /** A list that can be sorted brings its own. */
  header?: ReactNode;
  rowClass?: (match: Match) => string;
}

export function MatchTable({ data, matches, second, header, rowClass }: MatchTableProps) {
  return (
    <div className="table">
      <table className="matches">
        <thead>
          {header ?? (
            <tr>
              <th>Date</th>
              <th>{second === 'round' ? 'Round' : 'Competition'}</th>
              <th className="white">White</th>
              <th className="score">Result</th>
              <th>Black</th>
            </tr>
          )}
        </thead>
        <tbody>
          {matches.map((match) => {
            const competition = data.competition(match.competition);
            return (
              <tr key={match.id} className={rowClass?.(match)}>
                <td className="muted date">{match.playedOn ? showDay(match.playedOn) : 'No date'}</td>
                <td className="second">{second === 'round' ? (match.round ?? '–') : <CompetitionLink competition={competition} />}</td>
                <td className={match.result === '1-0' ? 'white winner' : 'white'}><Side data={data} match={match} id={match.white} /></td>
                <td className="score"><Link to={`/matches/${String(match.id)}/`}>{showResult(match)}</Link></td>
                <td className={match.result === '0-1' ? 'winner' : undefined}><Side data={data} match={match} id={match.black} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Side({ data, match, id }: { data: LeagueData; match: Match; id: number }) {
  const rating = ratingOn(data.ratings, id, match.playedOn, ratingKind(data.competition(match.competition)));
  return <><PlayerLink player={data.player(id)} />{rating !== null && <> <span className="rating">{rating}</span></>}</>;
}
