import { it } from 'vitest';
import { measurePairs } from './pairs';

// One file for each part, because Vitest runs separate files at the same time.
it('measures two sheets of one game, part 1', () => measurePairs(0, 3));
