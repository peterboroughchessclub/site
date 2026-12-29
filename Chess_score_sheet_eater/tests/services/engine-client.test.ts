import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EngineClient,
  type AnalysisRequest,
  type ConnectEngine,
} from '../../src/services/engine-client';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';

const request = (fen: string, lines = 1): AnalysisRequest => ({
  fen,
  lines,
  limit: { kind: 'depth', value: 10 },
});

/** An engine whose every reply is scripted by the test, so timing is under control. */
function setUp() {
  const engines: {
    sent: string[];
    closed: boolean;
    say: (line: string) => void;
    crash: () => void;
  }[] = [];
  const connect: ConnectEngine = ({ onLine, onError }) => {
    const engine = {
      sent: [] as string[],
      closed: false,
      say: onLine,
      crash: () => onError('It broke'),
    };
    engines.push(engine);
    return {
      send: (command) => engine.sent.push(command),
      close: () => {
        engine.closed = true;
      },
    };
  };
  const client = new EngineClient(connect);
  const engine = (index = 0) => {
    const found = engines[index];
    if (!found) throw new Error(`Engine ${index} was never started`);
    return found;
  };
  const makeReady = (index = 0) => {
    engine(index).say('uciok');
    engine(index).say('readyok');
  };
  return { client, engine, engines, makeReady };
}

const info = (depth: number, rank: number, cp: number, move: string) =>
  `info depth ${depth} multipv ${rank} score cp ${cp} nodes 100 time 5 pv ${move}`;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('EngineClient', () => {
  it('completes the handshake before searching', () => {
    const { client, engine } = setUp();
    client.analyse(request(START, 3));
    expect(engine().sent).toEqual(['uci']);
    expect(client.getState().status).toBe('loading');

    engine().say('uciok');
    expect(engine().sent).toEqual(['uci', 'isready']);

    engine().say('readyok');
    expect(client.getState().status).toBe('on');
    expect(engine().sent.slice(2)).toEqual([
      'setoption name MultiPV value 3',
      `position fen ${START}`,
      'go depth 10',
    ]);
  });

  it('waits for the old search to end, and never reports its output', () => {
    const { client, engine, makeReady } = setUp();
    client.analyse(request(START));
    makeReady();
    engine().sent.length = 0;

    client.analyse(request(AFTER_E4));
    expect(engine().sent).toEqual(['stop']);

    engine().say(info(9, 1, 999, 'e2e4'));
    engine().say('bestmove e2e4');
    expect(client.getState().analysis).toBeNull();
    expect(engine().sent).toContain(`position fen ${AFTER_E4}`);

    engine().say(info(1, 1, 20, 'e7e5'));
    engine().say('bestmove e7e5');
    expect(client.getState().analysis).toMatchObject({ fen: AFTER_E4, finished: true });
  });

  it('skips positions that were passed over quickly', () => {
    const { client, engine, makeReady } = setUp();
    client.analyse(request(START));
    makeReady();
    client.analyse(request('4k3/8/8/8/8/8/8/4K2R w K - 0 1'));
    client.analyse(request(AFTER_E4));
    engine().say('bestmove e2e4');

    const positions = engine().sent.filter((command) => command.startsWith('position'));
    expect(positions).toEqual([`position fen ${START}`, `position fen ${AFTER_E4}`]);
  });

  it('shows a depth only when all its lines have arrived, from the side of White', () => {
    const { client, engine, makeReady } = setUp();
    client.analyse(request(AFTER_E4, 2));
    makeReady();

    engine().say(info(5, 1, 30, 'e7e5'));
    vi.runAllTimers();
    expect(client.getState().analysis).toBeNull();

    engine().say(info(5, 2, 10, 'c7c5'));
    vi.runAllTimers();
    expect(client.getState().analysis).toMatchObject({
      depth: 5,
      finished: false,
      lines: [
        { score: { value: -30 }, pv: ['e7e5'] },
        { score: { value: -10 }, pv: ['c7c5'] },
      ],
    });
  });

  it('does not wait for more lines than there are legal moves', () => {
    const { client, engine, makeReady } = setUp();
    // The king in the corner has one legal move.
    client.analyse(request('7k/8/5K2/8/8/8/8/6R1 b - - 0 1', 3));
    makeReady();
    engine().say(info(5, 1, -900, 'h8h7'));
    vi.runAllTimers();
    expect(client.getState().analysis?.lines).toHaveLength(1);
  });

  it('limits how often it notifies the interface', () => {
    const { client, engine, makeReady } = setUp();
    client.analyse(request(START));
    makeReady();
    const listener = vi.fn();
    client.subscribe(listener);

    for (let depth = 1; depth <= 20; depth++) engine().say(info(depth, 1, depth, 'e2e4'));
    vi.runAllTimers();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(client.getState().analysis?.depth).toBe(20);
  });

  it('can be shut down and started again, ignoring the old engine', () => {
    const { client, engine, engines, makeReady } = setUp();
    client.analyse(request(START));
    client.shutDown();
    expect(engine(0).closed).toBe(true);
    expect(client.getState().status).toBe('off');

    client.analyse(request(START));
    expect(engines).toHaveLength(2);
    makeReady(0);
    expect(client.getState().status).toBe('loading');
    makeReady(1);
    expect(client.getState().status).toBe('on');
  });

  it('gives up on an engine that never answers, but not on one that did', () => {
    const { client, engine, makeReady } = setUp();
    client.analyse(request(START));
    vi.advanceTimersByTime(60_000);
    expect(client.getState().status).toBe('failed');
    expect(engine().closed).toBe(true);

    client.analyse(request(START));
    makeReady(1);
    vi.advanceTimersByTime(60_000);
    expect(client.getState().status).toBe('on');
  });

  it('reports a failure and can be retried', () => {
    const { client, engine, makeReady } = setUp();
    client.analyse(request(START));
    engine().crash();
    expect(client.getState()).toMatchObject({ status: 'failed', error: 'It broke' });
    expect(engine().closed).toBe(true);

    client.analyse(request(START));
    makeReady(1);
    expect(client.getState().status).toBe('on');
  });
});
