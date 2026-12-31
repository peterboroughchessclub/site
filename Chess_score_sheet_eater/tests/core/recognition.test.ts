import { describe, expect, it } from 'vitest';
import { applyMove, createGame } from '../../src/core/chess/game';
import { chanceInTop, measure, probabilityOfCorrect } from '../../src/core/recognition/accuracy';
import { candidatesFor, type Notation } from '../../src/core/recognition/notation';
import { scoreCandidate } from '../../src/core/recognition/reading';
import { editCost, textReading } from '../../src/core/recognition/text-score';

function after(...moves: string[]): string {
  return moves.reduce((fen, san) => {
    const move = applyMove(fen, san);
    if (!move) throw new Error(`${san} is illegal here`);
    return move.fenAfter;
  }, createGame().startFen);
}

function spellings(fen: string, san: string, notation: Notation = 'algebraic') {
  const found = candidatesFor(fen, notation).find((candidate) => candidate.san === san);
  if (!found) throw new Error(`${san} is not a candidate`);
  return found.spellings;
}

describe('algebraic spellings', () => {
  it('cover short pawn captures, as on the real sheets', () => {
    const fen = after('d4', 'd5', 'c4', 'c6');
    expect(spellings(fen, 'cxd5')).toEqual(expect.arrayContaining(['cxd5', 'cd5', 'cd', 'c:d5', 'xd5']));
  });

  it('cover captures that name the piece taken, for every piece', () => {
    const unusual = (fen: string, san: string) =>
      candidatesFor(fen, 'algebraic').find((candidate) => candidate.san === san)?.unusual;
    const pieces = '7k/8/3n4/2P5/8/1p6/B7/K7 w - - 0 1';
    expect(unusual(pieces, 'Bxb3')).toEqual(['BxP']);
    expect(unusual(pieces, 'cxd6')).toEqual(['PxN', 'cxN']);
    expect(unusual('6k1/8/8/2Q1r3/8/8/8/K7 w - - 0 1', 'Qxe5')).toEqual(['QxR']);
    expect(unusual('k7/8/8/8/8/8/1K6/4R2q w - - 0 1', 'Rxh1')).toEqual(['RxQ']);
    expect(unusual('7k/8/8/3r4/8/4N3/8/K7 w - - 0 1', 'Nxd5')).toEqual(['NxR']);
    const king = 'k7/8/8/8/5b2/6K1/8/8 w - - 0 1';
    expect(unusual(king, 'Kxf4')).toEqual(['KxB']);
    expect(unusual(king, 'Kg2')).toEqual([]);
  });

  it('cover en passant', () => {
    const fen = after('e4', 'a6', 'e5', 'd5');
    expect(spellings(fen, 'exd6')).toEqual(expect.arrayContaining(['edep', 'ede.p.', 'exd6']));
  });

  it('cover a forgotten origin, and one that is not needed', () => {
    // Both knights can go to d2.
    const fen = after('d4', 'd5', 'Nf3', 'Nf6');
    expect(spellings(fen, 'Nbd2')).toEqual(expect.arrayContaining(['Nbd2', 'Nd2', 'N1d2']));
    expect(spellings(after(), 'Nf3')).toContain('Ngf3');
  });

  it('cover check signs, promotion and castling', () => {
    expect(spellings(after('e4', 'f6', 'd4', 'g5'), 'Qh5#')).toEqual(
      expect.arrayContaining(['Qh5', 'Qh5#', 'Qh5++', 'Qh5mate']),
    );
    expect(spellings('8/4P1k1/8/8/8/8/8/4K3 w - - 0 1', 'e8=Q')).toEqual(['e8=Q', 'e8Q', 'e8(Q)']);
    expect(spellings('4k3/8/8/8/8/8/8/R3K2R w KQ - 0 1', 'O-O')).toEqual(['O-O']);
  });
});

describe('descriptive spellings', () => {
  it('count ranks from the side of the player to move', () => {
    expect(spellings(after(), 'd4', 'descriptive')).toContain('P-Q4');
    expect(spellings(after('d4'), 'Nf6', 'descriptive')).toEqual(
      expect.arrayContaining(['N-KB3', 'N-B3', 'Kt-KB3', 'KN-B3']),
    );
  });

  it('name captures by the piece taken, not by the square', () => {
    const fen = after('e4', 'd5');
    expect(spellings(fen, 'exd5', 'descriptive')).toEqual(
      expect.arrayContaining(['PxP', 'KPxP', 'PxQP']),
    );
  });
});

describe('textReading', () => {
  const scoreText = (read: string, candidates: ReturnType<typeof candidatesFor>) => {
    const reading = textReading(read);
    return candidates.map((candidate) => scoreCandidate(reading, candidate));
  };
  const best = (read: string, fen: string, notation: Notation = 'algebraic') => {
    const candidates = candidatesFor(fen, notation);
    const scores = scoreText(read, candidates);
    const top = Math.max(...scores);
    return candidates.filter((_, index) => scores[index] === top).map(({ san }) => san);
  };

  it('finds the move through typical misreadings', () => {
    expect(best('Nf3', after())).toEqual(['Nf3']);
    expect(best('NF 3.', after())).toEqual(['Nf3']);
    expect(best('P-Q4', after(), 'descriptive')).toEqual(['d4']);
    expect(best('0-0', after('e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5'))).toEqual(['O-O']);
  });

  it('keeps a real ambiguity as a tie', () => {
    expect(best('P-R3', after(), 'descriptive').sort()).toEqual(['a3', 'h3']);
    expect(best('Nd2', after('d4', 'd5', 'Nf3', 'Nf6')).sort()).toEqual(['Nbd2', 'Nfd2']);
  });

  it('prefers nothing when nothing was read', () => {
    expect(new Set(scoreText(' ', candidatesFor(after(), 'algebraic'))).size).toBe(1);
  });

  it('charges less for lookalikes and small marks than for other mistakes', () => {
    expect(editCost('Bg5', 'Bg5')).toBeLessThan(editCost('Bg5', 'BgS'));
    expect(editCost('Bg5', 'BgS')).toBeLessThan(editCost('Bg5', 'Bg2'));
    expect(editCost('Bg5', 'Bg5.')).toBeLessThan(editCost('Bg5', 'Bg5e'));
  });
});

describe('accuracy', () => {
  it('counts how often the correct move is first, or in the first three', () => {
    const scores = [0, -1, -2, -3];
    const accuracy = measure([
      { scores, correct: 0 },
      { scores, correct: 2 },
      { scores, correct: 3 },
      { scores, correct: 3 },
    ]);
    expect(accuracy).toMatchObject({ cells: 4, top1: 0.25, top3: 0.5, chance1: 0.25, chance3: 0.75 });
  });

  it('gives no credit for scoring every move the same', () => {
    const guess = { scores: new Array<number>(20).fill(0), correct: 7 };
    expect(chanceInTop(guess, 1)).toBeCloseTo(1 / 20);
    expect(chanceInTop(guess, 3)).toBeCloseTo(3 / 20);
    expect(probabilityOfCorrect(guess)).toBeCloseTo(1 / 20);
  });
});
