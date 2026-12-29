/** Runs the engine services against the real WebAssembly engine, in a Node child process. */
import { afterAll, expect, it } from 'vitest';
import { fenAtPly } from '../../src/core/chess/game';
import { importPgn } from '../../src/core/chess/pgn';
import { SAMPLE_GAMES } from '../../src/core/chess/sample-games';
import { EngineClient, type Analysis } from '../../src/services/engine-client';
import { PositionJudge } from '../../src/services/position-judge';
import { prepareStockfish } from '../support/stockfish';

const { connect, remove } = prepareStockfish();
afterAll(remove);

function finished(client: EngineClient, fen: string): Promise<Analysis> {
  return new Promise((resolve, reject) => {
    const check = () => {
      const { analysis, error } = client.getState();
      if (error) reject(new Error(error));
      if (analysis?.finished && analysis.fen === fen) resolve(analysis);
    };
    client.subscribe(check);
    check();
  });
}

it('finds mate, then keeps up with a user stepping rapidly through a game', async () => {
  const client = new EngineClient(connect);
  try {
    const mateIn1 = '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1';
    client.analyse({ fen: mateIn1, lines: 1, limit: { kind: 'depth', value: 8 } });
    const mate = await finished(client, mateIn1);
    expect(mate.lines[0]).toEqual({ score: { kind: 'mate', value: 1 }, pv: ['a1a8'] });

    const imported = importPgn(SAMPLE_GAMES[0]?.pgn ?? '');
    if (!imported.ok) throw new Error(imported.error);
    const seen = new Set<string>();
    client.subscribe(() => seen.add(client.getState().analysis?.fen ?? ''));

    // Far deeper than there is time for, so each step interrupts a running search.
    for (let ply = 0; ply < 30; ply++) {
      client.analyse({
        fen: fenAtPly(imported.game, ply),
        lines: 3,
        limit: { kind: 'depth', value: 40 },
      });
      await new Promise((resolve) => setTimeout(resolve, (ply % 4) * 15));
    }

    const last = fenAtPly(imported.game, 30);
    client.analyse({ fen: last, lines: 3, limit: { kind: 'depth', value: 8 } });
    const analysis = await finished(client, last);
    expect(analysis.lines).toHaveLength(3);
    expect(client.getState().status).toBe('on');
  } finally {
    client.shutDown();
  }
}, 20_000);

it('judges positions one after the other', async () => {
  const judge = new PositionJudge(connect);
  try {
    const shares = await Promise.all([
      // White, then Black, is a queen up. It is the other side's move.
      judge.whiteShare('4k3/8/8/8/8/8/8/3QK3 b - - 0 1'),
      judge.whiteShare('3qk3/8/8/8/8/8/8/4K3 w - - 0 1'),
      judge.whiteShare('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'),
    ]);
    expect(shares[0]).toBeGreaterThan(0.9);
    expect(shares[1]).toBeLessThan(0.1);
    expect(shares[2]).toBeCloseTo(0.5, 0);
  } finally {
    judge.close();
  }
}, 20_000);
