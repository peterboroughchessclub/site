import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';
import { legalMoves, parseFen, positionKey, type Position } from '../../src/core/chess/position';

const START = new Chess().fen();

/** The number of move sequences of a given length: the standard test of a move generator. */
function perft(position: Position, depth: number): number {
  const moves = legalMoves(position);
  if (depth === 1) return moves.length;
  return moves.reduce((sum, move) => sum + perft(move.next, depth - 1), 0);
}

function random(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 48271) % 2147483647) / 2147483647;
}

describe('legalMoves', () => {
  it.each([
    // Published counts. The second position is full of castling, pins and en passant.
    [START, 3, 8902],
    ['r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', 3, 97862],
    ['8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1', 4, 43238],
    ['r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1', 3, 9467],
  ])('counts the known number of positions from %s', (fen, depth, expected) => {
    expect(perft(parseFen(fen), depth)).toBe(expected);
  }, 20_000);

  it('gives exactly the moves of chess.js throughout random games', () => {
    const next = random(7);
    let checked = 0;
    for (let game = 0; game < 25; game++) {
      const chess = new Chess();
      let position = parseFen(chess.fen());
      for (let ply = 0; ply < 120 && !chess.isGameOver(); ply++) {
        const ours = legalMoves(position);
        expect(ours.map((move) => move.san).sort()).toEqual(chess.moves().sort());
        const chosen = ours[Math.floor(next() * ours.length)];
        if (!chosen) break;
        const { from, to, captured } = chess.move(chosen.san);
        expect([chosen.from, chosen.to]).toEqual([from, to]);
        expect(chosen.captured?.toLowerCase()).toBe(captured);
        expect(chosen.castling).toBe(chosen.next.castling);
        position = chosen.next;
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(1500);
  }, 20_000);
});

describe('positionKey', () => {
  const after = (...sans: string[]) =>
    sans.reduce((position, san) => {
      const move = legalMoves(position).find((candidate) => candidate.san === san);
      if (!move) throw new Error(`${san} is illegal here`);
      return move.next;
    }, parseFen(START));

  it('is the same however a position was reached', () => {
    expect(positionKey(after('d4', 'd5', 'Nf3'))).toBe(positionKey(after('Nf3', 'd5', 'd4')));
  });

  it('is worked out move by move, and equals the key of the board itself', () => {
    const next = random(5);
    for (let game = 0; game < 20; game++) {
      let position = parseFen(game % 2 ? START : 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1');
      for (let ply = 0; ply < 60; ply++) {
        const moves = legalMoves(position);
        for (const move of moves) {
          const { board, turn, castling, enPassant } = move.next;
          expect(move.nextKey).toBe(positionKey({ board, turn, castling, enPassant }));
        }
        const move = moves[Math.floor(next() * moves.length)];
        if (!move) break;
        position = move.next;
      }
    }
  }, 20_000);

  it('differs when castling rights or the side to move differ', () => {
    const moved = after('Nf3', 'Nf6', 'Rg1', 'Rg8', 'Rh1', 'Rh8');
    expect(positionKey(moved)).not.toBe(positionKey(after('Nf3', 'Nf6')));
    expect(positionKey(after('e4'))).not.toBe(positionKey(after('e3', 'e5')));
  });
});
