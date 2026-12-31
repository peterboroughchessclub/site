/**
 * Holds the conversation with a UCI engine. It knows nothing about React, workers or
 * WebAssembly: it is handed something that takes and returns lines of text.
 *
 * UCI is a stream of text with no request ids, so output cannot be matched to the
 * question that caused it. The client therefore allows one search at a time. To
 * change position it sends `stop`, waits for the `bestmove` that ends the old
 * search, and only then sends the next one. Otherwise, the old position's scores
 * would be shown against the new position.
 */
import { Chess } from 'chess.js';
import { messageOf } from '../core/message-of';
import { forWhite } from '../core/engine/evaluation';
import { parseUciLine, type Score, type SearchInfo } from '../core/engine/uci';

export interface EngineTransport {
  send(command: string): void;
  close(): void;
}

export type ConnectEngine = (handlers: {
  onLine: (line: string) => void;
  onError: (message: string) => void;
}) => EngineTransport;

export interface AnalysisRequest {
  readonly fen: string;
  readonly limit: { readonly kind: 'depth' | 'time'; readonly value: number };
  /** How many alternative moves to report (UCI calls this MultiPV). */
  readonly lines: number;
}

export interface EngineLine {
  /** From White's point of view. */
  readonly score: Score;
  readonly pv: readonly string[];
}

export interface Analysis {
  readonly fen: string;
  readonly depth: number;
  readonly nodes: number;
  readonly timeMs: number;
  readonly lines: readonly EngineLine[];
  readonly finished: boolean;
}

export interface EngineState {
  readonly status: 'off' | 'loading' | 'on' | 'failed';
  readonly error: string | null;
  readonly analysis: Analysis | null;
}

interface Search {
  readonly request: AnalysisRequest;
  readonly expectedLines: number;
  /** Lines of the depth being reported, held back until that depth is complete. */
  pending: SearchInfo[];
  latest: Analysis | null;
}

const OFF: EngineState = { status: 'off', error: null, analysis: null };
/** Early depths finish within a millisecond or so; the screen need not show each one. */
const PUBLISH_INTERVAL_MS = 80;
/**
 * If the .js loads but the .wasm does not, this engine build stays silent: no error
 * event reaches the page. Without a time limit, "Loading" would never end.
 */
const START_TIMEOUT_MS = 30_000;

export class EngineClient {
  private readonly connect: ConnectEngine;
  private readonly listeners = new Set<() => void>();
  private state: EngineState = OFF;
  private transport: EngineTransport | null = null;
  private ready = false;
  /** What the caller wants analysed now. */
  private wanted: AnalysisRequest | null = null;
  /** What the engine is actually working on, which may lag behind `wanted`. */
  private search: Search | null = null;
  private publishTimer: ReturnType<typeof setTimeout> | null = null;
  private startTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(connect: ConnectEngine) {
    this.connect = connect;
  }

  // `subscribe` and `getState` are the pair that React's useSyncExternalStore expects.
  // Arrow functions, so they can be passed around without losing `this`.
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getState = (): EngineState => this.state;

  /** Analyses a position, replacing any earlier request. Starts the engine if needed. */
  analyse(request: AnalysisRequest): void {
    this.wanted = request;
    if (!this.transport) this.start();
    else if (this.search) this.transport.send('stop');
    else this.startSearch();
  }

  /** Stops searching but keeps the engine loaded. */
  stop(): void {
    this.wanted = null;
    if (this.search) this.transport?.send('stop');
  }

  /** Ends the engine and frees its memory. A later `analyse` starts a new one. */
  shutDown(): void {
    this.reset();
    this.setState(OFF);
  }

  private start(): void {
    this.setState({ status: 'loading', error: null, analysis: null });

    // An engine that has been shut down can still have messages on the way.
    let transport: EngineTransport | null = null;
    const isCurrent = () => transport !== null && transport === this.transport;
    try {
      transport = this.connect({
        onLine: (line) => {
          if (isCurrent()) this.receive(line);
        },
        onError: (message) => {
          if (isCurrent()) this.fail(message);
        },
      });
    } catch (error) {
      this.fail(messageOf(error));
      return;
    }
    this.transport = transport;
    this.startTimer = setTimeout(
      () => this.fail('The chess engine did not start. Check your connection and try again.'),
      START_TIMEOUT_MS,
    );
    transport.send('uci');
  }

  private receive(line: string): void {
    const message = parseUciLine(line);
    switch (message?.type) {
      case 'uciok':
        this.transport?.send('isready');
        break;
      case 'readyok':
        this.ready = true;
        this.clearStartTimer();
        this.setState({ ...this.state, status: 'on' });
        this.startSearch();
        break;
      case 'info':
        this.collect(message);
        break;
      case 'bestmove':
        this.finishSearch();
        break;
    }
  }

  private startSearch(): void {
    if (!this.ready || !this.transport || !this.wanted) return;
    const { fen, limit, lines } = this.wanted;
    const legalMoves = new Chess(fen).moves().length;
    this.search = {
      request: this.wanted,
      expectedLines: Math.min(lines, legalMoves),
      pending: [],
      latest: null,
    };
    this.transport.send(`setoption name MultiPV value ${lines}`);
    this.transport.send(`position fen ${fen}`);
    this.transport.send(`go ${limit.kind === 'depth' ? 'depth' : 'movetime'} ${limit.value}`);
  }

  private collect(info: SearchInfo): void {
    const { search } = this;
    if (!search || search.request !== this.wanted) return;

    if (info.rank === 1) search.pending = [];
    search.pending.push(info);
    if (search.pending.length < search.expectedLines) return;

    const { fen } = search.request;
    search.latest = {
      fen,
      depth: info.depth,
      nodes: info.nodes,
      timeMs: info.timeMs,
      lines: search.pending.map(({ score, pv }) => ({ score: forWhite(score, fen), pv })),
      finished: false,
    };
    this.publishTimer ??= setTimeout(() => this.publish(), PUBLISH_INTERVAL_MS);
  }

  private publish(): void {
    this.clearTimer();
    const { search } = this;
    if (search?.latest && search.request === this.wanted) {
      this.setState({ ...this.state, analysis: search.latest });
    }
  }

  private finishSearch(): void {
    const { search } = this;
    if (!search) return;
    const superseded = search.request !== this.wanted;
    if (search.latest) search.latest = { ...search.latest, finished: true };
    this.publish();
    this.search = null;
    if (superseded) this.startSearch();
  }

  private fail(message: string): void {
    this.reset();
    this.setState({ status: 'failed', error: message, analysis: null });
  }

  private reset(): void {
    this.clearTimer();
    this.clearStartTimer();
    this.transport?.close();
    this.transport = null;
    this.ready = false;
    this.wanted = null;
    this.search = null;
  }

  private clearTimer(): void {
    if (this.publishTimer !== null) clearTimeout(this.publishTimer);
    this.publishTimer = null;
  }

  private clearStartTimer(): void {
    if (this.startTimer !== null) clearTimeout(this.startTimer);
    this.startTimer = null;
  }

  private setState(state: EngineState): void {
    this.state = state;
    for (const listener of this.listeners) listener();
  }
}
