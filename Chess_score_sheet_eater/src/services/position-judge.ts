/**
 * Asks the engine for one number about one position at a time.
 *
 * `EngineClient` is made for watching an analysis grow, and drops a search as soon as the
 * position changes. Here every question needs its answer, so they wait in line.
 */
import { forWhite, whiteShare } from '../core/engine/evaluation';
import { parseUciLine, type Score } from '../core/engine/uci';
import type { ConnectEngine, EngineTransport } from './engine-client';

/**
 * A blunder shows at once, so a short look does: about 4 ms, where depth 10 takes 11 ms. Counting
 * positions instead of time gives the same answers on every device.
 */
const LIMIT = 'depth 8 nodes 5000';
/** An engine whose .wasm is missing says nothing at all. */
const TIMEOUT_MS = 15_000;
const CLOSED = 'The chess engine was closed.';

export class PositionJudge {
  private readonly connect: ConnectEngine;
  private readonly limit: string;
  /** Also of questions that wait for their answer. */
  private readonly known = new Map<string, Promise<number>>();
  /** Counts how often it was closed. What was asked before that needs no answer any more. */
  private round = 0;
  private transport: EngineTransport | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private onLine: (line: string) => void = () => undefined;
  private onError: (error: Error) => void = () => undefined;

  constructor(connect: ConnectEngine, limit = LIMIT) {
    this.connect = connect;
    this.limit = limit;
  }

  /** White's expected share of the point, from 0 to 1. The game must not be over. */
  readonly whiteShare = (fen: string): Promise<number> => {
    const known = this.known.get(fen);
    if (known) return known;
    const { round } = this;
    const answer = this.queue.then(() => {
      if (round !== this.round) throw new Error(CLOSED);
      return this.ask(fen);
    });
    this.known.set(fen, answer);
    // One failure must not block the questions after it, and may be over the next time.
    this.queue = answer.catch(() => this.known.delete(fen));
    return answer;
  };

  /** Loads the engine, so that the first question need not wait for that. */
  start(): void {
    const { round } = this;
    this.queue = this.queue.then(() => (round === this.round ? this.open() : undefined)).catch(() => undefined);
  }

  /** Ends the engine and frees its memory. Answers are kept, and a new question restarts it. */
  close(): void {
    this.round += 1;
    this.onError(new Error(CLOSED));
    this.transport?.close();
    this.transport = null;
  }

  private async open(): Promise<void> {
    if (this.transport) return;
    this.transport = this.connect({
      onLine: (line) => this.onLine(line),
      onError: (message) => this.onError(new Error(message)),
    });
    await this.talk(['uci'], 'uciok');
  }

  private async ask(fen: string): Promise<number> {
    await this.open();
    let score: Score | null = null;
    await this.talk([`position fen ${fen}`, `go ${this.limit}`], 'bestmove', (line) => {
      const message = parseUciLine(line);
      if (message?.type === 'info') score = message.score;
    });
    if (!score) throw new Error('The chess engine gave no score.');
    return whiteShare(forWhite(score, fen));
  }

  /** Sends some commands, and waits for the kind of line that ends the answer. */
  private talk(
    commands: readonly string[],
    last: 'uciok' | 'bestmove',
    onLine?: (line: string) => void,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => this.onError(new Error('The chess engine did not answer.')),
        TIMEOUT_MS,
      );
      this.onError = (error) => {
        clearTimeout(timer);
        reject(error);
      };
      this.onLine = (line) => {
        onLine?.(line);
        if (parseUciLine(line)?.type !== last) return;
        clearTimeout(timer);
        resolve();
      };
      for (const command of commands) this.transport?.send(command);
    });
  }
}
