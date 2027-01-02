import type { Player } from './types';

export const nameOf = ({ firstName, lastName }: Pick<Player, 'firstName' | 'lastName'>) => `${firstName} ${lastName}`.trim();

/**
 * Surnames as visitors see them: Florian B. Two people who would then look the same get more letters, such as
 * Chris Mi. and Chris Mu. Nothing helps if their whole names are the same.
 */
export function withShortSurnames<T extends Pick<Player, 'firstName' | 'lastName'>>(players: T[]): T[] {
  const plain = (text: string) => text.trim().toLowerCase();
  const namesakes = Map.groupBy(players, ({ firstName }) => plain(firstName));
  return players.map((player) => {
    const letters = [...player.lastName.trim()];
    const others = (namesakes.get(plain(player.firstName)) ?? [])
      .map(({ lastName }) => plain(lastName))
      .filter((other) => other !== plain(player.lastName));
    let count = Math.min(1, letters.length);
    while (count < letters.length && others.some((other) => other.startsWith(plain(letters.slice(0, count).join(''))))) count++;
    return { ...player, lastName: count ? `${letters.slice(0, count).join('')}.` : '' };
  });
}
