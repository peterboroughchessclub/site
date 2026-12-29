import { describe, expect, it } from 'vitest';
import { gameFromMoves } from '../../src/core/chess/game';
import { opinionsOn, readAnswer, writeQuestion } from '../../src/core/reconstruction/second-opinion';

const game = gameFromMoves(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'O-O']);
const all = game.moves.map((_, ply) => ({ ply, label: `${Math.floor(ply / 2) + 1}${ply % 2 ? 'b' : 'w'}` }));

describe('a second opinion', () => {
  it('asks only about the moves in doubt, and marks them in the game', () => {
    const question = writeQuestion(game, all.slice(2, 3), 'algebraic');
    expect(question).toContain('1. e4 e5 2. Nf3? Nc6 3. Bb5 a6 4. O-O');
    expect(question).toContain('nothing else: 2w');
    expect(writeQuestion(game, all, 'descriptive')).toContain('N-KB3');
  });

  it('reads answers in the shapes that AIs use', () => {
    const text = 'Here you go:\n- **1w**: e4\n12. b – Nxd5+\n| 3w | Bb5 |\n4w: `0-0`\n5b: ?';
    expect([...readAnswer(text)]).toEqual([
      ['1w', 'e4'],
      ['12b', 'Nxd5+'],
      ['3w', 'Bb5'],
      ['4w', '0-0'],
      ['5b', '?'],
    ]);
  });

  it('takes only legal moves, however they are written', () => {
    const answers = new Map([['2w', 'Ng1f3'], ['2b', 'Nd4'], ['3w', 'Bc4'], ['4w', '0-0']]);
    expect(opinionsOn(game, all, answers).map(({ label, san }) => [label, san])).toEqual([
      ['2w', null],
      ['2b', null],
      ['3w', 'Bc4'],
      ['4w', 'O-O'],
    ]);
  });
});
