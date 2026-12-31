import { describe, expect, it } from 'vitest';
import { createGame } from '../../src/core/chess/game';
import { parseFen } from '../../src/core/chess/position';
import { textReading } from '../../src/core/recognition/text-score';
import { lookForRowsAgain, isForgottenRow } from '../../src/core/reconstruction/forgotten-row';
import { GameSearch } from '../../src/core/reconstruction/reconstruct';

/** Black's Nd4 and White's Re8+ are possible only after 13. Rxe2 Nc6. */
const BEFORE = 'e4 e6 Nf3 c5 Bc4 d5 exd5 exd5 Bb5+ Bd7 Qe2+ Be7 Ne5 Nf6 O-O O-O Re1 Re8 b3 Bd6 Nxd7 Rxe2 Nxf6+ Qxf6';
const AFTER = 'Nc3 Nd4 Re8+ Rxe8 Bxe8 Qe5';
const START = parseFen(createGame().startFen);

async function read(text: string, known: readonly string[] = []) {
  const entries = text.split(' ').map((word) => ({ reading: textReading(word), written: true }));
  const search = new GameSearch(START, [{ entries, notation: 'algebraic' }]);
  const found = await lookForRowsAgain(search.reconstruct({ known }), {
    known: known.length,
    whiteShare: () => Promise.resolve(0.5),
    search: (sans) => Promise.resolve(search.reconstruct({ known: sans })),
    score: (beginnings) => Promise.resolve(search.scoreBeginnings(beginnings)),
    clashes: (game) => Promise.resolve(search.clashes(game)),
    rows: (...asked) => Promise.resolve(search.forgottenRows(...asked)),
  });
  const { moves } = found;
  return {
    moves,
    sans: moves.map(({ san }) => san).join(' '),
    rows: moves.flatMap((_, ply) => (isForgottenRow(moves, ply) ? [ply] : [])),
  };
}

// Real searches, which take a slow machine a while.
describe('a forgotten row', { timeout: 30_000 }, () => {
  it('is found from a later move that is impossible without it', async () => {
    const { moves, sans, rows } = await read(`${BEFORE} ${AFTER}`);
    expect(rows).toHaveLength(1);
    const [ply = 0] = rows;
    expect(moves.slice(ply, ply + 2).map(({ san }) => san).sort()).toEqual(['Nc6', 'Rxe2']);
    expect(sans.endsWith('Nd4 Re8+ Rxe8 Bxe8 Qe5')).toBe(true);
    // It stays a guess.
    expect(moves[ply]?.probability).toBeLessThanOrEqual(0.5);
  });

  it("can begin with Black's move", async () => {
    // After 1. e4 the moves e5 and Nf3 were forgotten, and Nxe5 needs both.
    const { rows, sans } = await read('e4 Nc6 Nxe5 Nxe5 d4 Ng6 Bc4 Nf6 O-O Be7');
    expect(rows).toEqual([1]);
    expect(sans).toBe('e4 e5 Nf3 Nc6 Nxe5 Nxe5 d4 Ng6 Bc4 Nf6 O-O Be7');
  });

  it('is found even if another move would explain its absence', async () => {
    // 3...e6 4. Nf3 is missing. With 1...e5 instead of f5, all the rest would be legal, too.
    const after = 'Be7 e3 O-O Bd3 b6 O-O Bb7 a3 Ne4 Ne2 d6 Nf4 Qd7 Qc2 g5 Ne2 Qe8 Nd2 Nxd2 Bxd2 Nd7 f4 g4';
    const { sans, rows } = await read(`d4 f5 c4 Nf6 Nc3 ${after}`);
    expect(rows).toHaveLength(1);
    // Before or after 2...Nf6 leads to the same position, so the sheet cannot tell where the row was.
    expect(sans.split(' ').slice(0, 7).sort()).toEqual(['Nc3', 'Nf3', 'Nf6', 'c4', 'd4', 'e6', 'f5']);
    expect(sans.endsWith(after)).toBe(true);
  });

  it('is not made up for a sheet that makes sense, nor for one slip', async () => {
    expect((await read('e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7')).rows).toEqual([]);
    expect((await read('e4 e5 Nf3 Nc6 Bb5 a6 Ba5 Nf6 O-O Be7')).rows).toEqual([]);
  });

  it('is completed from its first move, if the user adds that', async () => {
    const { sans } = await read(`${BEFORE} ${AFTER}`, [...BEFORE.split(' '), 'Rxe2']);
    expect(sans).toBe(`${BEFORE} Rxe2 Nc6 ${AFTER}`);
  });

  it('can be longer, if the user adds the moves', async () => {
    const added = [...BEFORE.split(' '), 'Rxe2', 'h6', 'h3', 'Nc6'];
    expect((await read(`${BEFORE} ${AFTER}`, added)).sans).toBe(`${added.join(' ')} ${AFTER}`);
  });

  it('says what is impossible if no single row explains it', async () => {
    const { moves, rows } = await read('e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1 b5 Qh8 d6 c3 O-O h3');
    expect(rows).toEqual([]);
    expect(moves[12]?.says).toBe('Qh8');
  });
});
