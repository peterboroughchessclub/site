import { describe, expect, it } from 'vitest';
import type { Game } from '../../src/core/chess/game';
import { importPgn } from '../../src/core/chess/pgn';
import { legalMoves, parseFen } from '../../src/core/chess/position';
import { SAMPLE_GAMES } from '../../src/core/chess/sample-games';
import { castlingReading } from '../../src/core/recognition/reading';
import { textReading } from '../../src/core/recognition/text-score';
import { GameSearch, reconstruct, type Entry, type WrittenSheet } from '../../src/core/reconstruction/reconstruct';
import { random, simulate } from '../support/simulate';

const START = parseFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');

/** One text for each sheet, with `_` for an empty cell. */
const sheet = (text: string): WrittenSheet => ({
  entries: text.split(' ').map((word) => {
    const written = word !== '_';
    return { reading: textReading(written ? word : ''), written };
  }),
  notation: 'algebraic',
});
const read = (text: string, known: string[] = []) => reconstruct(START, [sheet(text)], { known });
const readBoth = (first: string, second: string) => reconstruct(START, [sheet(first), sheet(second)]);
const sans = (result: ReturnType<typeof read>) => result.moves.map(({ san }) => san).join(' ');

describe('reconstruct', () => {
  it('reads a clear game, and is sure of it', () => {
    const result = read('e4 e5 Nf3 Nc6 Bb5 a6');
    expect(sans(result)).toBe('e4 e5 Nf3 Nc6 Bb5 a6');
    // Nothing follows the last move to confirm it, so that one may be less certain.
    const sure = result.moves.slice(0, -1).every(({ probability }) => probability > 0.8);
    expect(sure).toBe(true);
    expect(result.unused).toEqual([]);
  });

  it('understands captures that name the piece taken, between moves in the usual notation', () => {
    const result = read('e4 e5 Nf3 Nc6 Bb5 a6 BxN PxB NxP Qd4 Nf3 QxP');
    expect(sans(result)).toBe('e4 e5 Nf3 Nc6 Bb5 a6 Bxc6 dxc6 Nxe5 Qd4 Nf3 Qxe4+');
  });

  it('settles which pawn was taken from later moves', () => {
    // The knight can take on e5 or on d4. From e5 it goes on to f7, and from d4 to b5.
    expect(read('e4 e5 Nf3 d5 d3 d4 a3 a6 NxP h6 Nxf7').moves[8]?.san).toBe('Nxe5');
    expect(read('e4 e5 Nf3 d5 d3 d4 a3 a5 NxP h6 Nb5').moves[8]?.san).toBe('Nxd4');
  });

  it('takes an unclear first move for a usual one, but believes a clear one', () => {
    expect(read('?4 Nf6 Nf3 g6').moves[0]?.san).toMatch(/^[de]4$/);
    expect(read('f4 Nf6 Nf3 g6').moves[0]?.san).toBe('f4');
    expect(read('a4 Nf6 Nf3 g6').moves[0]?.san).toBe('a4');
  });

  it('settles a doubtful cell from later ones', () => {
    // "Nd2" fits either knight. Only one of them leaves a knight on f3 to go to e5.
    const result = read('d4 d5 Nf3 Nf6 Nd2 e6 Ne5');
    expect(result.moves[4]?.san).toBe('Nbd2');
    expect(read('d4 d5 Nf3 Nf6 Nd2 e6 Nc3').moves[4]?.san).toBe('Nfd2');
  });

  it('lets a move much later in the game settle a doubtful cell', () => {
    // Any pawn could have gone to the sixth rank, until the bishop comes out eight moves later.
    const move = read('d4 ?6 Nf3 Nf6 c4 a5 Nc3 h5 a3 Be7').moves[1];
    expect(move?.san).toBe('e6');
    expect(move?.probability).toBeGreaterThan(0.9);
    expect(read('d4 ?6 Nf3 Nf6 c4 a5 Nc3 h5 a3 Ng4').moves[1]?.probability).toBeLessThan(0.5);
  });

  it('keeps what later moves proved, even if a cell after them is illegible', () => {
    // Nxe5 on move 5 needs a pawn there. The bishop's square is only clear two moves
    // after the illegible cell, too late for a narrow search.
    const clear = 'e4 e? Nf3 Nf6 Nc3 Nc6 a3 Bc5 Nxe5 Bxf2+ Kxf2 Nxe5';
    const move = read(`${clear} ??? a6 Bb2 b6 Bc1`).moves[1];
    expect(move?.san).toBe('e5');
    expect(move?.probability).toBeGreaterThan(0.95);
  });

  it('goes back to an earlier king move when a later cell is certainly castling', () => {
    // Read by itself, the third cell is a king move, after which nobody can castle.
    const text = 'e4 e5 Ke2 Nc6 Nf3 a6 g3 d6 Bg2 h6 Qe1 b6';
    expect(sans(read(text))).toContain('Ke2');
    const { entries, notation } = sheet(text);
    const pinned = entries.map((entry, cell) =>
      cell === 10 ? { ...entry, reading: castlingReading('O-O') } : entry,
    );
    const result = reconstruct(START, [{ entries: pinned, notation }]);
    expect(result.moves[10]).toMatchObject({ san: 'O-O', matchesInk: true });
    expect(sans(result)).not.toContain('Ke2');
    expect(result.moves[2]?.san).toMatch(/2$/);
  });

  it('lets castling that it reads itself correct an earlier king move', () => {
    const text = 'e4 e5 Ke2 Nc6 Nf3 a6 g3 d6 Bg2 h6 O-O b6';
    // Even a search that keeps very few games must not lose the right one before the castling.
    for (const beam of [3, 20, 120]) {
      const result = reconstruct(START, [sheet(text)], { beam });
      expect(result.moves[10]?.san).toBe('O-O');
      expect(sans(result)).not.toContain('Ke2');
    }
  });

  it('reports real doubt, with the alternatives', () => {
    const move = read('d4 d5 Nf3 Nf6 Nd2').moves[4];
    expect(move?.probability).toBeCloseTo(0.5, 1);
    expect(move?.alternatives[0]?.probability).toBeCloseTo(0.5, 1);
    expect([move?.san, move?.alternatives[0]?.san].sort()).toEqual(['Nbd2', 'Nfd2']);
  });

  it('accepts a wrong move by the writer, and says the ink does not match', () => {
    // As on a real sheet: a queen move written when only the king can answer.
    const result = read('e4 e5 Bc4 Nc6 Qh5 Nf6 Qf7#');
    expect(sans(result)).toBe('e4 e5 Bc4 Nc6 Qh5 Nf6 Qxf7#');
    const impossible = read('e4 e5 Nf3 Nc6 Bc4 Rdxh1+ O-O');
    expect(impossible.moves[5]?.matchesInk).toBe(false);
    expect(impossible.moves[6]?.san).toBe('O-O');
  });

  it('copes with a repeated cell, an ending in words, and an empty cell', () => {
    const repeated = read('e4 e5 Nf3 Nf3 Nc6 Bb5 a6');
    expect(sans(repeated)).toBe('e4 e5 Nf3 Nc6 Bb5 a6');
    expect(repeated.unused).toEqual([{ sheet: 0, cell: 3 }]);

    const ended = read('e4 e5 Nf3 Resigns');
    expect(sans(ended)).toBe('e4 e5 Nf3');
    expect(ended.unused).toEqual([{ sheet: 0, cell: 3 }]);

    const empty = read('e4 e5 _ Nc6 Bb5 a6 Bxc6');
    expect(empty.moves).toHaveLength(7);
    expect(empty.moves[3]?.san).toBe('Nc6');
  });

  it('puts back a move that was never written', () => {
    const result = read('e4 e5 Nf3 Bb5 a6 Ba4 Nf6 O-O Be7');
    expect(result.moves).toHaveLength(10);
    expect(result.moves[3]?.cells).toEqual([null]);
    expect(result.moves[4]).toMatchObject({ san: 'Bb5', cells: [3] });
  });

  it('keeps to the moves already known, and reads the rest in their light', () => {
    const text = 'd4 d5 Nf3 Nf6 Nd2 e6 Nb3';
    const known = ['d4', 'd5', 'Nf3', 'Nf6', 'Nfd2'];
    const result = read(text, known);
    expect(result.moves[4]).toMatchObject({ san: 'Nfd2', probability: 1, alternatives: [] });
    expect(result.moves[6]?.san).toBe('Nb3');
  });

  it('finds the cell of each known move, even if one was never written', () => {
    const result = read('e4 Nf3 Nc6 Bb5 a6', ['e4', 'e5', 'Nf3']);
    expect(sans(result)).toBe('e4 e5 Nf3 Nc6 Bb5 a6');
    expect(result.moves.map(({ cells }) => cells[0])).toEqual([0, null, 1, 2, 3, 4]);
  });

  it('offers only alternatives that are legal at that point', () => {
    const { moves } = read('e4 e5 Nf8 Nc6 Bd5 a6 Bo4');
    let position = START;
    for (const move of moves) {
      const legal = legalMoves(position);
      const all = legal.map(({ san }) => san);
      expect(all).toEqual(expect.arrayContaining(move.alternatives.map(({ san }) => san)));
      position = legal.find(({ san }) => san === move.san)?.next ?? position;
    }
  });

  it('leaves out cells after the end that only seemed written', () => {
    // A reader that finds nothing in a cell gives the empty text the best score.
    const nothing = { reading: textReading(''), written: true };
    const { entries } = sheet('e4 e5 Nf3 Nc6');
    const found = reconstruct(START, [{ entries: [...entries, nothing, nothing], notation: 'algebraic' }]);
    expect(sans(found)).toBe('e4 e5 Nf3 Nc6');
  });

  it('does not make up moves between the end and a stray mark far below it', () => {
    const played = 'e4 e5 Nf3 Nc6';
    expect(sans(read(`${played} _ _ _ _ _ _ N _ _ _ _ _ _ _ 1`))).toBe(played);
    // After as many cells as this, the game did go on.
    expect(read(`${played} _ _ _ _ _ _ a6 a3 b6 b3 c6 c3 d6`).moves.length).toBeGreaterThan(9);
  });

  it('settles a doubtful cell from the other sheet', () => {
    const result = readBoth('d4 d5 Nf3 Nf6 N?d2 e6', 'd4 d5 Nf3 Nf6 Nfd2 e6');
    expect(result.moves[4]).toMatchObject({ san: 'Nfd2', cells: [4, 4] });
    expect(result.moves[4]?.probability).toBeGreaterThan(0.9);
  });

  it('follows two sheets that are out of step', () => {
    const whole = 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7';
    const result = readBoth(whole, 'e4 e5 Nf3 Bb5 a6 Ba4 Nf6 O-O Be7');
    expect(sans(result)).toBe(whole);
    expect(result.moves[3]?.cells).toEqual([3, null]);
    expect(result.moves[9]?.cells).toEqual([9, 8]);
  });

  it('goes on when only one player kept writing', () => {
    const whole = 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6';
    expect(sans(readBoth('e4 e5 Nf3', whole))).toBe(whole);
  });

  it('accepts a different notation on each sheet', () => {
    const second: WrittenSheet = { ...sheet('P-K4 P-K4 N-KB3 N-QB3'), notation: 'descriptive' };
    const result = reconstruct(START, [sheet('e4 e5 Nf3 Nc6'), second]);
    expect(sans(result)).toBe('e4 e5 Nf3 Nc6');
    expect(result.conflict).toBeLessThan(0.5);
  });

  it('notices sheets of different games', () => {
    const same = readBoth('e4 e5 Nf3 Nc6 Bb5 a6', 'e4 e5 Nf3 Nc6 Bb5 a6');
    const other = readBoth('e4 e5 Nf3 Nc6 Bb5 a6', 'd4 Nf6 c4 g6 Nc3 Bg7');
    expect(same.conflict).toBeLessThan(0.5);
    expect(other.conflict).toBeGreaterThan(2);
  });

  it('returns no moves for no cells', () => {
    expect(reconstruct(START, [{ entries: [], notation: 'algebraic' }]).moves).toEqual([]);
  });
});

describe('GameSearch', () => {
  it('compares beginnings by the cells just after them', () => {
    // The third cell could be either knight, but only one can go on to b3.
    const search = new GameSearch(START, [sheet('d4 d5 Nd2 Nf6 Nb3 e6')]);
    const [right, wrong] = search.scoreBeginnings([
      ['d4', 'd5', 'Nd2'],
      ['d4', 'd5', 'Nf3'],
    ]);
    expect(right?.moves.join(' ')).toBe('d4 d5 Nd2 Nf6 Nb3 e6');
    expect(right?.score).toBeGreaterThan(wrong?.score ?? 0);
  });

  it('gives the same answers when it is asked again', () => {
    const cells = [sheet('d4 d5 Nd2 Nf6 Nb3 e6')];
    const search = new GameSearch(START, cells);
    search.scoreBeginnings([['d4', 'd5', 'Nc3']]);
    search.reconstruct({ known: ['d4', 'd6'] });
    expect(search.reconstruct()).toEqual(reconstruct(START, cells));
  });

  it('scores beginnings together exactly as one by one', () => {
    const search = new GameSearch(START, [sheet('d4 d5 Nd2 Nf6 Nb3 e6 Nf3 Be7')]);
    const start = ['d4', 'd5', 'Nd2', 'Nf6'];
    const beginnings = ['Nb3', 'Nb1', 'Ngf3', 'c4'].map((san) => [...start, san]);
    expect(search.scoreBeginnings(beginnings)).toEqual(beginnings.flatMap((own) => search.scoreBeginnings([own])));
  });
});

describe('reconstruct on famous games with simulated errors', () => {
  const games = SAMPLE_GAMES.map(({ name, pgn }) => {
    const imported = importPgn(pgn);
    if (!imported.ok) throw new Error(imported.error);
    return { name, game: imported.game };
  });
  const share = (game: Game, entries: Entry[]) => {
    const { moves } = reconstruct(parseFen(game.startFen), [{ entries, notation: 'algebraic' }]);
    const right = game.moves.filter(({ san }, ply) => moves[ply]?.san === san).length;
    return right / game.moves.length;
  };

  it.each(games)('restores $name with 1 character in 10 misread', ({ game }) => {
    const entries = simulate(game, { misread: 0.1 }, random(11));
    expect(share(game, entries)).toBeGreaterThan(0.95);
  }, 20_000);
});
