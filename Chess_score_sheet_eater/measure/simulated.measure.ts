/**
 * Whole games rebuilt from text with simulated mistakes, by the reader and by the writer.
 * This shows how good a recogniser must be before the search can do the rest.
 */
import { it } from 'vitest';
import { importPgn } from '../src/core/chess/pgn';
import { SAMPLE_GAMES } from '../src/core/chess/sample-games';
import { random, simulate } from '../tests/support/simulate';
import { review, reviewRow } from './compare';

it('measures the search on simulated mistakes', async () => {
  const table: Record<string, Record<string, string | number>> = {};
  for (const slips of [0, 0.05]) {
    for (const misread of [0.05, 0.1, 0.2, 0.3]) {
      const reviews = await Promise.all(
        SAMPLE_GAMES.map(({ pgn }, index) => {
        const imported = importPgn(pgn);
        if (!imported.ok) throw new Error(imported.error);
        const { game } = imported;
        const entries = simulate(game, { misread, slips }, random(1000 + index));
        return review(game, [{ entries, notation: 'algebraic' }]);
        }),
      );
      table[`${misread * 100}% misread, ${slips * 100}% slips`] = reviewRow(reviews);
    }
  }
  console.log('\nSimulated: characters misread by the reader, and slips by the writer');
  console.table(table);
});
