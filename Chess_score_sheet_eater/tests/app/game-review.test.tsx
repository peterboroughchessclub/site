// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/app/App';
import { createGame, gameFromMoves } from '../../src/core/chess/game';
import { parseFen } from '../../src/core/chess/position';
import { defaultQuads, FORMS } from '../../src/core/scoresheet/layout';
import { castlingReading, UNREAD } from '../../src/core/recognition/reading';
import { textReading } from '../../src/core/recognition/text-score';
import { reconstruct } from '../../src/core/reconstruction/reconstruct';
import { readCells } from '../../src/services/recognition/read-cells';
import type { FoundGame, ReadSheet } from '../../src/services/reconstruction/messages';
import type { SheetReply, SheetRequest } from '../../src/services/scoresheet/messages';
import { openSearch } from '../../src/services/reconstruction/open-search';
import type { MoveCell } from '../../src/services/scoresheet/pipeline';
import { memoryStore, type Decisions } from '../../src/services/storage';

// Workers and the model do not exist here. The search itself is the real one.
vi.mock('../../src/services/recognition/read-cells');
vi.mock('../../src/services/reconstruction/open-search');
/** Stands in for the search: these sheets, with these moves known. */
const findGame = vi.fn<(request: { sheets: readonly ReadSheet[]; known: readonly string[] }) => Promise<FoundGame>>();
vi.mock('../../src/services/position-judge', () => ({
  PositionJudge: class {
    whiteShare = () => Promise.resolve(0.5);
    start() {}
    close() {}
  },
}));

const image = { width: 1, height: 1, data: new Uint8Array(1) };
const newSheet = () =>
  Array.from({ length: 10 }, (_, index): MoveCell => ({
    number: Math.floor(index / 2) + 1,
    side: index % 2 === 0 ? 'white' : 'black',
    image,
    written: index < 7,
  }));
const NOTHING: Decisions = { delivered: false, known: [], notations: [null], ends: [null] };

/** What is in each cell. The model's scores are only a reference to it here. */
const TEXTS = ['d4', 'd5', 'Nf3', 'Nf6', 'Nd2', 'e6', 'Nb3'];
const scoresOf = TEXTS.map((_, index) => Float32Array.of(index));
/** The other player's sheet says which knight it was. */
const SECOND = ['d4', 'd5', 'Nf3', 'Nf6', 'Nfd2', 'e6', 'Nb3'];

/** A sheet of another game. */
const OTHER = ['e4', 'c5', 'Bc4', 'e6', 'Qh5', 'a6', 'Qxf7'];

/** A king that seems to move, and castles later. */
const KING = ['e4', 'e5', 'Nf3', 'Nc6', 'Ke2', 'a6', 'Qe1'];

const lastRequest = () => findGame.mock.lastCall?.[0];

/** Stands in for the worker that finds the cells in a photo. */
class FakeWorker {
  onmessage: ((event: { data: SheetReply }) => void) | null = null;
  postMessage({ id }: SheetRequest) {
    const form = FORMS[0];
    const blocks = defaultQuads(form, 1, 1).map((corners) => ({ corners, nodes: [], found: 1 }));
    const reading = { form, detected: true, names: null, blocks, cells: newSheet() };
    const steps = { evened: image, ink: image, lines: image };
    setTimeout(() => this.onmessage?.({ data: { id, type: 'opened', sheet: { steps, reading } } }), 0);
  }
  terminate() {}
}

/** The board of a game with photos, as someone left it. */
async function show(start = NOTHING, moves: readonly string[] = []) {
  const store = memoryStore();
  const saved = { id: 'one', savedAt: 1, game: gameFromMoves(moves), ply: 0 };
  await store.saveGame(saved);
  const sheets = start.notations.map(() => ({ photo: new Blob(['photo']), grid: null }));
  await store.saveScan({ gameId: 'one', sheets, decisions: start });
  render(
    <MemoryRouter initialEntries={['/board']}>
      <App store={store} games={[saved]} />
    </MemoryRouter>,
  );
  return { user: userEvent.setup(), store };
}

describe('reading a game from its cells', () => {
  beforeEach(() => {
    vi.stubGlobal('Worker', FakeWorker);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    vi.mocked(readCells).mockResolvedValue(scoresOf);
    vi.mocked(openSearch).mockImplementation((sheets) => ({
      find: (known) => findGame({ sheets, known }),
      score: (beginnings) => Promise.resolve(beginnings.map((moves) => ({ score: 0, moves }))),
      clashes: () => Promise.resolve([]),
      rows: () => Promise.resolve({ without: 0, rows: [] }),
      helpers: 0,
      close: () => undefined,
    }));
    findGame.mockImplementation(({ sheets, known }) => {
      const written = sheets.map(({ cells, notation }) => ({
        entries: cells.map(({ scores, written, castles }) => ({
          reading: castles
            ? castlingReading(castles)
            : scores
              ? textReading([...TEXTS, ...SECOND, ...OTHER, ...KING][scores[0] ?? 0] ?? '')
              : UNREAD,
          written,
        })),
        notation: notation ?? 'algebraic',
      }));
      const found = reconstruct(parseFen(createGame().startFen), written, { known });
      return Promise.resolve({ ...found, notations: written.map(({ notation }) => notation) });
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  async function read() {
    const shown = await show();
    // It starts with the first move in doubt.
    await screen.findByRole('region', { name: 'Move 3, White' });
    return shown;
  }

  it('marks the ambiguous move, and searches again when it is corrected', async () => {
    const { user } = await read();
    const check = screen.getByRole('region', { name: 'Move 3, White' });
    const isRight = within(check).getByRole('button', { name: /is right$/ });
    const other = isRight.textContent?.startsWith('Nbd2') ? 'Nfd2' : 'Nbd2';
    await user.click(within(check).getByRole('button', { name: new RegExp(`^${other}`) }));

    expect(await screen.findByRole('button', { name: `${other} Checked` })).toBeInTheDocument();
    expect(lastRequest()?.known).toEqual(['d4', 'd5', 'Nf3', 'Nf6', other]);
    // Reading the ink is slow and gives the same result, so it happens only once.
    expect(readCells).toHaveBeenCalledTimes(1);
  });

  it('confirms a move, and all before it, without searching', async () => {
    const { user, store } = await read();
    await user.click(screen.getByRole('button', { name: /^Nf6/ }));
    await user.click(screen.getByRole('button', { name: 'Nf6 is right' }));
    expect(screen.getAllByRole('button', { name: /Checked$/ })).toHaveLength(4);
    expect(findGame).toHaveBeenCalledTimes(1);
    expect((await store.scan('one'))?.decisions.known).toEqual(['d4', 'd5', 'Nf3', 'Nf6']);
  });

  it('ends the game where the user says, and can take that back', async () => {
    const { user } = await read();
    await user.click(screen.getByRole('button', { name: /^e6/ }));
    await user.click(screen.getByRole('button', { name: 'The game ended before this' }));
    const restore = await screen.findByRole('button', { name: 'Bring back the later cells' });
    expect(screen.queryByRole('button', { name: /^e6/ })).not.toBeInTheDocument();
    const written = lastRequest()?.sheets[0]?.cells.filter((cell) => cell.written);
    expect(written).toHaveLength(5);

    await user.click(restore);
    expect(await screen.findByRole('button', { name: /^e6/ })).toBeInTheDocument();
  });

  it('goes back for castling that seemed impossible, past a confirmed move', async () => {
    vi.mocked(readCells).mockResolvedValue(KING.map((_, i) => Float32Array.of(21 + i)));
    const { user } = await show();
    await user.click(await screen.findByRole('button', { name: /^Ke2/ }));
    await user.click(screen.getByRole('button', { name: 'Ke2 is right' }));
    await user.click(screen.getByRole('button', { name: /^Qe1/ }));
    await user.click(screen.getByRole('button', { name: 'It says O-O' }));

    expect(await screen.findByRole('button', { name: /^O-O / })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Ke2/ })).not.toBeInTheDocument();
    expect(lastRequest()?.known).toEqual(['e4', 'e5', 'Nf3', 'Nc6']);
    expect(lastRequest()?.sheets[0]?.cells[6]?.castles).toBe('O-O');
    expect(screen.queryByText(/No likely game/)).not.toBeInTheDocument();
  });

  it('says so when castling that was pointed out fits no game', async () => {
    // Nobody can castle on the very first move.
    await show({ ...NOTHING, castling: [{ sheet: 0, cell: 0, san: 'O-O' }] });
    expect(await screen.findByText(/No likely game has O-O at move 1\./)).toBeInTheDocument();
  });

  it('uses the second sheet, and shows the handwriting of both', async () => {
    vi.mocked(readCells).mockResolvedValue([...scoresOf, ...SECOND.map((_, i) => Float32Array.of(7 + i))]);
    const start = { ...NOTHING, notations: [null, null], ends: [null, null] };
    const { user } = await show(start);
    await user.click(await screen.findByRole('button', { name: /^Nfd2 9\d%|^Nfd2 100%/ }));
    expect(screen.getAllByRole('img', { name: 'The handwriting' })).toHaveLength(2);
    expect(screen.queryByText(/do not seem to be from the same game/)).not.toBeInTheDocument();
  });

  it('continues with what was decided before', async () => {
    await show({ delivered: true, known: ['d4', 'd5'], notations: ['algebraic'], ends: [null] }, ['d4', 'd5', 'c4']);
    expect(await screen.findByRole('button', { name: 'd5 Checked' })).toBeInTheDocument();
    // The board has this game already, perhaps with changes that must not be undone.
    expect(await screen.findByRole('button', { name: /^c4/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Nf3/ })).not.toBeInTheDocument();
  });

  it('keeps two sheets of different games away from the board', async () => {
    vi.mocked(readCells).mockResolvedValue([...scoresOf, ...OTHER.map((_, i) => Float32Array.of(14 + i))]);
    await show({ ...NOTHING, notations: [null, null], ends: [null, null] });
    expect(await screen.findByRole('alert')).toHaveTextContent('do not seem to be from the same game');
    expect(screen.queryByRole('button', { name: /^d4/ })).not.toBeInTheDocument();
  });

  it('reports a failure and offers to try again', async () => {
    vi.mocked(readCells).mockRejectedValueOnce(new Error('The handwriting reader failed.'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { user } = await show();
    expect(await screen.findByRole('alert')).toHaveTextContent('The handwriting reader failed.');
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('region', { name: 'Move 3, White' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
