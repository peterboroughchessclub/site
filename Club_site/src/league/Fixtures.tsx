import { useEffect, useRef } from 'react';
import { CLUB_MENU } from '../../../Chess_score_sheet_eater/src/app/club-menu';
import { leavePhoto } from '../../../Chess_score_sheet_eater/src/app/given-photo';
import { Icon } from '../app/Icon';
import { showDay } from '../core/days';
import { inOrder, SCANNER, scanAddress } from '../core/fixtures';
import type { Match } from '../core/types';
import { usualOrder } from './CompetitionsPage';
import type { LeagueData } from './data';
import { CompetitionLink, fullName, PlayerLink } from './names';

/** Games to be played, a card for each round of each competition. */
export function Fixtures({ data, matches, isNamed = true }: { data: LeagueData; matches: Match[]; isNamed?: boolean }) {
  const rounds = [...Map.groupBy(matches.toSorted(inOrder), ({ competition, round, playedOn }) => [competition, round, playedOn].join('/')).entries()]
    .flatMap(([key, games]) => (games[0] ? [{ key, games, first: games[0], competition: data.competition(games[0].competition) }] : []))
    .sort((a, b) => (a.first.playedOn ?? '').localeCompare(b.first.playedOn ?? '') || usualOrder(a.competition, b.competition));
  useEffect(() => { renewScanner().catch(() => undefined); }, []);
  return (
    <div className="boards">
      {rounds.map(({ key, games, first, competition }) => (
        <div key={key} className="board fixtures">
          <div>
            {isNamed && <h3><CompetitionLink competition={competition} /></h3>}
            <p className="muted">{first.round !== null && `Round ${String(first.round)}, `}{first.playedOn ? showDay(first.playedOn, 'long') : 'no date yet'}</p>
          </div>
          <ul className="card plain-list">
            {games.map((match) => (
              <li key={match.id}>
                <span className="muted small">{match.board ?? ''}</span>
                <span><PlayerLink player={data.player(match.white)} /> <span className="muted">v</span> <PlayerLink player={data.player(match.black)} /></span>
                <CameraLink data={data} match={match} />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** To the score sheet reader, which is a separate app, so not a link of this one. */
export function ScanLink({ data, match }: { data: LeagueData; match: Match }) {
  const [white, black] = [data.player(match.white), data.player(match.black)];
  return (
    <a className="button" href={scanAddress(match, data.competition(match.competition), white, black)}>
      <Icon path={CLUB_MENU.reader.icon} />Scan the score sheet
    </a>
  );
}

const CAMERA = 'M4 8h4l2-3h4l2 3h4v11H4zM12 10a3.25 3.25 0 1 0 0 6.5a3.25 3.25 0 0 0 0-6.5z';

/** On a phone one tap opens its camera, and the scanner gets the photo. A computer's camera opens in the scanner. */
function CameraLink({ data, match }: { data: LeagueData; match: Match }) {
  const camera = useRef<HTMLInputElement>(null);
  const [white, black] = [data.player(match.white), data.player(match.black)];
  const label = `Photograph the score sheet of ${fullName(white)} v ${fullName(black)}`;
  const address = (photo: 'ready' | 'camera') => scanAddress(match, data.competition(match.competition), white, black, photo);
  const handOver = async (photo: File) => {
    // If this browser cannot keep the photo, the scanner opens without it and asks for one.
    const isLeft = await leavePhoto(photo).then(() => true, () => false);
    location.assign(address(isLeft ? 'ready' : 'camera'));
  };
  return (
    <>
      <a
        className="scan" href={address('camera')} aria-label={label} title={label}
        onClick={(event) => {
          if (!matchMedia('(pointer: coarse)').matches) return;
          event.preventDefault();
          camera.current?.click();
        }}
      ><Icon path={CAMERA} /></a>
      <input
        ref={camera} type="file" accept="image/*" capture="environment" hidden
        onChange={({ target }) => {
          const photo = target.files?.[0];
          target.value = '';
          if (photo) void handOver(photo);
        }}
      />
    </>
  );
}

/** Someone who used the scanner before may still have an old one on their device, which ignores the names. */
async function renewScanner() {
  if (!('serviceWorker' in navigator)) return;
  await (await navigator.serviceWorker.getRegistration(SCANNER))?.update();
}
