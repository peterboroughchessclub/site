import type { SavedGame } from '../../services/storage';

/** Each is compared with the ink, so a very long list would be slow. */
const MOST = 48;

/** The players of the saved games, latest first. Guesses are left out, or mistakes would spread. */
export function knownNames(games: readonly SavedGame[]): string[] {
  const names = games.flatMap(({ game, guesses = [] }) =>
    (['White', 'Black'] as const).flatMap((color) => {
      const name = game.tags[color]?.trim();
      return name && name !== '?' && !guesses.includes(color) ? [name] : [];
    }),
  );
  return [...new Set(names)].slice(0, MOST);
}
