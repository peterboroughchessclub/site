import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { GrayImage } from '../../src/core/scoresheet/image';
import { readCells } from '../../src/services/recognition/read-cells';
import type { ReadRequest } from '../../src/services/recognition/messages';
import type { ReadSheet, SearchRequest } from '../../src/services/reconstruction/messages';
import { openSearch } from '../../src/services/reconstruction/open-search';

/** Answers as soon as the test says so. */
class FakeWorker {
  static all: FakeWorker[] = [];
  readonly requests: (ReadRequest | SearchRequest)[] = [];
  isEnded = false;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: { message: string }) => void) | null = null;
  constructor() {
    FakeWorker.all.push(this);
  }
  postMessage(request: ReadRequest | SearchRequest) {
    this.requests.push(request);
  }
  terminate() {
    this.isEnded = true;
  }
  reply(data: unknown) {
    this.onmessage?.({ data });
  }
}

const cores = (hardwareConcurrency: number, deviceMemory = 8) =>
  vi.stubGlobal('navigator', { hardwareConcurrency, deviceMemory });
/** Lets everything that waits for a Promise go on. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  FakeWorker.all = [];
  vi.stubGlobal('Worker', FakeWorker);
  vi.stubGlobal('location', { href: 'https://example.test/' });
  cores(8);
});
afterEach(() => vi.unstubAllGlobals());

/** Each cell is as wide as its place in the list. */
const cellsOf = (count: number): GrayImage[] =>
  Array.from({ length: count }, (_, width) => ({ width, height: 1, data: new Uint8Array(1) }));
const cellsFor = (worker: FakeWorker) => (worker.requests[0] as ReadRequest).cells;
const read = (cells: GrayImage[], signal = new AbortController().signal, onProgress = vi.fn()) =>
  readCells(cells, { signal, onProgress });

it('shares the cells out in whole batches, and puts the answers back in order', async () => {
  const onProgress = vi.fn();
  const answer = read(cellsOf(100), undefined, onProgress);
  expect(FakeWorker.all.map((worker) => cellsFor(worker).length)).toEqual([40, 40, 20]);
  FakeWorker.all[1]?.reply({ type: 'progress', done: 8, total: 40 });
  FakeWorker.all[0]?.reply({ type: 'progress', done: 16, total: 40 });
  expect(onProgress.mock.calls).toEqual([[8, 100], [24, 100]]);
  for (const worker of FakeWorker.all.toReversed()) {
    worker.reply({ type: 'read', scores: cellsFor(worker).map(({ width }) => Float32Array.of(width)) });
  }
  expect((await answer).map(([first]) => first)).toEqual(cellsOf(100).map(({ width }) => width));
  expect(FakeWorker.all.every(({ isEnded }) => isEnded)).toBe(true);
});

it('uses one worker for a few cells, and on a small device', () => {
  void read(cellsOf(40));
  expect(FakeWorker.all).toHaveLength(1);
  cores(8, 2);
  void read(cellsOf(100));
  expect(FakeWorker.all).toHaveLength(2);
});

it('ends all reading workers when one fails or the user cancels', async () => {
  const failing = read(cellsOf(100));
  FakeWorker.all[2]?.reply({ type: 'failed', error: 'broken' });
  await expect(failing).rejects.toThrow('could not be loaded');
  expect(FakeWorker.all.every(({ isEnded }) => isEnded)).toBe(true);

  FakeWorker.all = [];
  const controller = new AbortController();
  const cancelled = read(cellsOf(100), controller.signal);
  controller.abort(new Error('cancelled'));
  await expect(cancelled).rejects.toThrow('cancelled');
  expect(FakeWorker.all.every(({ isEnded }) => isEnded)).toBe(true);
});

const SHEET: ReadSheet = { cells: [], notation: null };
const GAME = { moves: [], unused: [], score: 0, conflict: 0, notations: ['descriptive'] };
const typesFor = (worker: FakeWorker) => (worker.requests as SearchRequest[]).map(({ type }) => type);

async function searchOf(sheets: ReadSheet[], signal = new AbortController().signal) {
  const search = openSearch(sheets, signal);
  const found = search.find([]);
  await settle();
  FakeWorker.all[0]?.reply({ type: 'found', game: GAME });
  await found;
  return search;
}

it('gets help once the game is found, tells the helpers its notation, and shares out the questions', async () => {
  const search = await searchOf([SHEET]);
  expect(FakeWorker.all).toHaveLength(4);
  expect(FakeWorker.all[1]?.requests[0]).toEqual({ type: 'open', sheets: [{ cells: [], notation: 'descriptive' }] });
  const answers = Array.from({ length: 5 }, (_, ply) => search.rows({ moves: [] }, ply, 9));
  await settle();
  // The fifth waits until the first is free.
  expect(FakeWorker.all.map(typesFor)).toEqual([['open', 'find', 'rows'], ['open', 'rows'], ['open', 'rows'], ['open', 'rows']]);
  FakeWorker.all.forEach((worker, index) => worker.reply({ type: 'rowsTried', rows: { without: index, rows: [] } }));
  await settle();
  expect(typesFor(FakeWorker.all[0] as FakeWorker)).toEqual(['open', 'find', 'rows', 'rows']);
  FakeWorker.all[0]?.reply({ type: 'rowsTried', rows: { without: 4, rows: [] } });
  expect((await Promise.all(answers)).map(({ without }) => without)).toEqual([0, 1, 2, 3, 4]);
  search.close();
  expect(FakeWorker.all.every(({ isEnded }) => isEnded)).toBe(true);
});

it('keeps to one search worker for two sheets, whose cells only that one has paired', async () => {
  const search = await searchOf([SHEET, SHEET]);
  expect(search.helpers).toBe(0);
  expect(FakeWorker.all).toHaveLength(1);
});

it('ends all search workers when the user cancels, and answers nobody who still waits', async () => {
  const controller = new AbortController();
  const search = await searchOf([SHEET], controller.signal);
  const answers = Array.from({ length: 6 }, (_, ply) => search.rows({ moves: [] }, ply, 9));
  await settle();
  controller.abort(new Error('cancelled'));
  const ends = await Promise.allSettled(answers);
  expect(ends.every(({ status }) => status === 'rejected')).toBe(true);
  expect(FakeWorker.all.every(({ isEnded }) => isEnded)).toBe(true);
});
