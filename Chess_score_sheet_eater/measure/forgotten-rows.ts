/** Takes rows out of real sheets, as if the player had forgotten them, and sees whether the app notices. */
import { parseFen } from '../src/core/chess/position';
import { inkReading } from '../src/core/recognition/ink-reading';
import { UNREAD } from '../src/core/recognition/reading';
import { isForgottenRow } from '../src/core/reconstruction/forgotten-row';
import { PositionJudge } from '../src/services/position-judge';
import { prepareStockfish } from '../tests/support/stockfish';
import { findBest } from './compare';
import { readWithModel } from './model';
import { loadSheets } from './sheets';

/** Also counts rows found on the sheet as it is, where none is missing. */
export async function measureForgottenRows(number: number, most = 6): Promise<void> {
  const [sheet] = await loadSheets(number);
  if (!sheet) return;
  const written = sheet.allCells.filter((cell) => cell.written);
  const scores = await readWithModel(written.map((cell) => cell.image));
  const readings = new Map(written.map((cell, index) => [cell, inkReading(scores[index] ?? new Float32Array())]));
  const entries = sheet.allCells.map((cell) => ({ reading: readings.get(cell) ?? UNREAD, written: cell.written }));
  const truth = sheet.game.moves.map(({ san }) => san);
  const engine = prepareStockfish();
  const judge = new PositionJudge(engine.connect);
  const search = (cells: typeof entries) =>
    findBest(judge, parseFen(sheet.game.startFen), [{ entries: cells, notation: sheet.notation }], []);
  const whole = await search(entries);
  const invented = whole.moves.filter((_, ply) => isForgottenRow(whole.moves, ply)).length;
  const count = {
    'rows invented on the whole sheet': invented, taken: 0, 'row found nearby': 0, 'both moves right': 0, 'all later moves right': 0, 'later moves right at once': 0 };
  // Odd and even, so that some rows begin with Black's move.
  for (let ply = 9; ply + 12 < truth.length && count.taken < most; ply += 9) {
    const left = entries.toSpliced(ply, 2);
    const { moves } = await search(left);
    const row = moves.findIndex((_, at) => Math.abs(at - ply) <= 8 && isForgottenRow(moves, at));
    const later = truth.slice(ply + 10);
    const right = later.filter((san, index) => moves[ply + 10 + index]?.san === san).length;
    count.taken += 1;
    if (row >= 0) count['row found nearby'] += 1;
    if (row >= 0 && [0, 1].every((at) => truth.slice(Math.max(0, ply - 8), ply + 10).includes(moves[row + at]?.san ?? ''))) count['both moves right'] += 1;
    if (right === later.length) count['all later moves right'] += 1;
    count['later moves right at once'] += right / later.length;
  }
  count['later moves right at once'] /= Math.max(1, count.taken);
  console.log(`FORGOTTEN sheet ${number}`, JSON.stringify(count));
  judge.close();
  engine.remove();
}
