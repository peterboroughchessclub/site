import { it } from 'vitest';
import { measureGames } from './whole-game';

// One file for each part, because Vitest runs separate files at the same time.
it('measures whole games, part 6', () => measureGames(5, 6));
