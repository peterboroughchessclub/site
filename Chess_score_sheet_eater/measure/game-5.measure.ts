import { it } from 'vitest';
import { measureGame } from './whole-game';

// One file for each sheet, because Vitest runs separate files at the same time.
it('measures the whole game on sheet 5', () => measureGame(5));
