// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/app/App';
import {
  defaultQuads,
  FORMS,
  formOf,
  lineCount,
  moveNumber,
  type BlockForm,
  type Form,
  type Quad,
} from '../../src/core/scoresheet/layout';
import { readCells } from '../../src/services/recognition/read-cells';
import { readNames } from '../../src/services/names/read-names';
import { openSearch } from '../../src/services/reconstruction/open-search';
import type { FoundGame, ReadSheet } from '../../src/services/reconstruction/messages';
import type { SheetReply, SheetRequest } from '../../src/services/scoresheet/messages';
import type { GrayImage, SheetReading } from '../../src/services/scoresheet/pipeline';
import { memoryStore, type Store } from '../../src/services/storage';

// These have their own workers, and their own tests.
vi.mock('../../src/services/recognition/read-cells');
const nameReader = vi.hoisted(() => ({ isThere: true }));
vi.mock('../../src/services/names/read-names', () => ({
  get canReadNames() {
    return nameReader.isThere;
  },
  readNames: vi.fn(),
}));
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

const image: GrayImage = { width: 1, height: 1, data: new Uint8Array(1) };

/** Crossings of a perfectly flat block. */
function nodesIn([a, b, , d]: Quad, block?: BlockForm) {
  if (!block) return [];
  const last = lineCount(block) - 1;
  return Array.from({ length: last + 1 }, (_, line) =>
    block.columns.map(({ at }) => ({ x: a.x + (b.x - a.x) * at, y: a.y + ((d.y - a.y) * line) / last })),
  );
}

function reading({ detected = true, found = 1, form = FORMS[0] as Form } = {}): SheetReading {
  return {
    form,
    detected,
    names: null,
    blocks: defaultQuads(form, 1, 1).map((corners, index) => ({ corners, nodes: nodesIn(corners, form.blocks[index]), found })),
    cells: Array.from({ length: 60 }, (_, row) => moveNumber(form, 0, row)).flatMap((number) =>
      (['white', 'black'] as const).map((side) => ({ number, side, image, written: number <= 3 })),
    ),
  };
}

/** Stands in for the worker. The real pipeline has its own tests, in Node. */
class FakeWorker {
  static answer: (request: SheetRequest) => SheetReply;
  static requests: SheetRequest[] = [];
  static running = 0;
  onmessage: ((event: { data: SheetReply }) => void) | null = null;
  constructor() {
    FakeWorker.running += 1;
  }
  postMessage(request: SheetRequest) {
    FakeWorker.requests.push(request);
    setTimeout(() => this.onmessage?.({ data: FakeWorker.answer(request) }), 0);
  }
  terminate() {
    FakeWorker.running -= 1;
  }
}

const opened = (id: number, result: SheetReading): SheetReply => ({
  id,
  type: 'opened',
  sheet: { steps: { evened: image, ink: image, lines: image }, reading: result },
});

/** The last move is uncertain. */
const FOUND: FoundGame = {
  moves: ['e4', 'e5', 'Nf3'].map((san, index) => ({
    san,
    cells: [index],
    probability: index < 2 ? 0.99 : 0.6,
    alternatives: index < 2 ? [] : [{ san: 'Nh3', probability: 0.4 }],
    matchesInk: true,
  })),
  unused: [],
  score: 0,
  conflict: 0,
  notations: ['algebraic'],
};

/** The scan of the only game. */
const scanIn = async (store: Store) => store.scan((await store.games())[0]?.id ?? '');

describe('scan screen', () => {
  beforeEach(() => {
    FakeWorker.requests = [];
    FakeWorker.running = 0;
    FakeWorker.answer = ({ id }) => opened(id, reading());
    vi.stubGlobal('Worker', FakeWorker);
    vi.mocked(readCells).mockResolvedValue([]);
    vi.mocked(openSearch).mockImplementation((sheets) => ({
      find: (known) => findGame({ sheets, known }),
      score: (beginnings) => Promise.resolve(beginnings.map((moves) => ({ score: 0, moves }))),
      clashes: () => Promise.resolve([]),
      rows: () => Promise.resolve({ without: 0, rows: [] }),
      helpers: 0,
      close: () => undefined,
    }));
    // Most tests here are about the photo, so the search does not finish.
    findGame.mockReturnValue(new Promise(() => undefined));
    // jsdom has none of these.
    URL.createObjectURL = () => 'blob:photo';
    URL.revokeObjectURL = () => undefined;
    // Chrome returns a promise here, which an effect must not pass on to React.
    Element.prototype.scrollIntoView = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    nameReader.isThere = true;
    localStorage.clear();
  });

  const photo = (name = 'sheet.jpg') => new File(['pixels'], name, { type: 'image/jpeg' });

  async function scan(store = memoryStore(), address = '/scan') {
    render(
      <MemoryRouter initialEntries={[address]}>
        <App store={store} />
      </MemoryRouter>,
    );
    const user = userEvent.setup();
    await user.upload(await screen.findByLabelText('Score sheet photo'), photo());
    return user;
  }

  /** Leaves the moves in doubt for later. */
  async function scanToBoard(store?: Store) {
    const user = await scan(store);
    await screen.findByRole('button', { name: 'e4 99%' });
    await user.click(await screen.findByRole('button', { name: 'Close' }));
    await user.click(screen.getByRole('button', { name: 'First position' }));
    return user;
  }

  it('goes to the board and asks about the first move in doubt, without any button', async () => {
    findGame.mockResolvedValue(FOUND);
    const store = memoryStore();
    const user = await scan(store);
    await user.click(await screen.findByRole('button', { name: 'Nf3 is right' }));

    expect(await screen.findByText('Every move looks right.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Nf3 Checked' })).toBeInTheDocument();
    expect((await store.games()).map(({ game }) => game.moves.length)).toEqual([3]);
    expect(findGame).toHaveBeenCalledTimes(1);
    expect(FakeWorker.requests).toHaveLength(1);
  });

  it('says whose sheet to photograph, and can forget it', async () => {
    render(<MemoryRouter initialEntries={['/scan#white=Florian+B.&black=Dave+W.']}><App /></MemoryRouter>);
    expect(await screen.findByText('Florian B. v Dave W.')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Scan another game' }));
    expect(screen.queryByText('Florian B. v Dave W.')).toBeNull();
  });

  it('reads the photo that was taken in the list of fixtures', async () => {
    findGame.mockResolvedValue(FOUND);
    const left = new Map<string, Response>([['/fixture-photo', new Response('pixels')]]);
    vi.stubGlobal('caches', {
      open: () => Promise.resolve({ match: (key: string) => Promise.resolve(left.get(key)) }),
      delete: () => { left.clear(); return Promise.resolve(true); },
    });
    const store = memoryStore();
    render(<MemoryRouter initialEntries={['/scan#white=Florian+B.&black=Dave+W.&event=Div+1&date=2027-01-14&photo=ready']}><App store={store} /></MemoryRouter>);
    expect(await screen.findByRole('button', { name: 'Nf3 is right' })).toBeInTheDocument();
    expect(FakeWorker.requests).toHaveLength(1);
    expect(left.size).toBe(0);
    expect((await store.games())[0]?.game.tags).toMatchObject({ White: 'Florian B.', Black: 'Dave W.', Event: 'Div 1', Date: '2027.01.14' });
  });

  it('keeps the names that came with a fixture', async () => {
    findGame.mockResolvedValue(FOUND);
    const store = memoryStore();
    await scan(store, '/scan#white=Florian+B.&black=Dave+W.&event=Div+1&date=2027-01-14&round=3');
    expect(await screen.findByRole('button', { name: 'Nf3 is right' })).toBeInTheDocument();
    const [saved] = await store.games();
    expect(saved?.game.moves).toHaveLength(3);
    expect(saved?.game.tags).toEqual({ White: 'Florian B.', Black: 'Dave W.', Event: 'Div 1', Date: '2027.01.14', Round: '3' });
    expect(readNames).not.toHaveBeenCalled();
  });

  it('goes straight to the board if there is nothing to check', async () => {
    findGame.mockResolvedValue({ ...FOUND, moves: FOUND.moves.map((move) => ({ ...move, probability: 0.99, alternatives: [] })) });
    await scan();
    expect(await screen.findByText('Every move looks right.')).toBeInTheDocument();
  });

  it('marks moves in doubt on the board, and leads back to them', async () => {
    findGame.mockResolvedValue(FOUND);
    const user = await scanToBoard();
    expect(screen.getByRole('button', { name: /^Nf3 60%\s*\?\s*not sure$/ })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Check next move' }));
    expect(await screen.findByRole('button', { name: 'Nf3 is right' })).toBeInTheDocument();
    expect(findGame).toHaveBeenCalledTimes(1);
  });

  it('updates the game on the board after a correction, and remembers what it was', async () => {
    findGame.mockResolvedValue(FOUND);
    const store = memoryStore();
    const user = await scan(store);
    await screen.findByRole('button', { name: 'Nf3 is right' });
    const corrected = FOUND.moves.map((move, i) => (i === 2 ? { ...move, san: 'Nh3' } : move));
    findGame.mockResolvedValue({ ...FOUND, moves: corrected });
    await user.click(await screen.findByRole('button', { name: /^Nh3/ }));
    // That was the last one, so the board follows.
    expect(await screen.findByText('Every move looks right.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Nh3 Checked' })).toBeInTheDocument();
    expect((await scanIn(store))?.decisions).toMatchObject({ first: ['e4', 'e5', 'Nf3'], corrected: [2], known: ['e4', 'e5', 'Nh3'] });
  });

  it('says what makes a move uncertain', async () => {
    const moves = FOUND.moves.map((move, i) => (i === 1 ? { ...move, matchesInk: false } : move));
    findGame.mockResolvedValue({ ...FOUND, moves });
    const user = await scan();
    // Nearly certain from the game alone, so a percentage would hide the reason.
    expect(await screen.findByRole('button', { name: /^e5 Ink unclear/ })).toBeInTheDocument();
    expect(screen.getByText(/looks like a different move, but this one fits/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'e5 is right' }));
    expect(await screen.findByText(/More than one move fits both/)).toBeInTheDocument();
  });

  it('explains why it chose a move that looks less likely than another', async () => {
    const moves = FOUND.moves.map((move, i) =>
      i === 0 ? { ...move, probability: 0.1, alternatives: [{ san: 'd4', probability: 0.9 }] } : move,
    );
    findGame.mockResolvedValue({ ...FOUND, moves });
    await scan();
    expect(await screen.findByText(/Here d4 seems likelier, but the rest of the game fits e4/)).toBeInTheDocument();
  });

  it('stays with the photo while the grid is adjusted, but reads the moves', async () => {
    findGame.mockResolvedValue(FOUND);
    FakeWorker.answer = (request) =>
      request.type === 'open'
        ? opened(request.id, reading({ detected: false }))
        : { id: request.id, type: 'adjusted', reading: reading() };
    const user = await scan();
    expect(await screen.findByRole('alert')).toHaveTextContent('No score sheet grid was found');
    expect(findGame).not.toHaveBeenCalled();

    screen.getByRole('button', { name: /^Top left corner/ }).focus();
    await user.keyboard('{ArrowRight}');
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Next: check the moves' })).toBeEnabled());
  });

  describe('when a move is changed on the board', () => {
    const start = async (store = memoryStore()) => {
      findGame.mockResolvedValueOnce(FOUND);
      const user = await scanToBoard(store);
      return { user, store };
    };
    const play = async (user: ReturnType<typeof userEvent.setup>, san: string) =>
      user.type(screen.getByRole('textbox', { name: 'Type a move' }), `${san}{Enter}`);
    const gameOf = (...sans: string[]): FoundGame => ({
      ...FOUND,
      moves: sans.map((san, index) => ({
        san,
        cells: [index],
        probability: index === 2 ? 0.6 : 1,
        alternatives: [],
        matchesInk: true,
      })),
    });

    it('reads the later moves again, and can undo that', async () => {
      const { user, store } = await start();
      findGame.mockResolvedValueOnce(gameOf('d4', 'd5', 'c4'));
      await play(user, 'd4');
      expect(await screen.findByRole('button', { name: /^c4 60%\s*\?/ })).toBeInTheDocument();
      expect(findGame.mock.lastCall?.[0].known).toEqual(['d4']);
      // The photo was opened before, and the user is still at the move they changed.
      expect(FakeWorker.requests).toHaveLength(1);
      expect(screen.getByRole('button', { name: 'd4 Checked' })).toHaveAttribute('aria-current', 'step');
      expect((await scanIn(store))?.decisions.known).toEqual(['d4']);

      await user.click(screen.getByRole('button', { name: 'Undo' }));
      expect(screen.getByRole('button', { name: 'e4 99%' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'e5 99%' })).toBeInTheDocument();
      expect((await scanIn(store))?.decisions.known).toEqual([]);
      expect(findGame).toHaveBeenCalledTimes(2);
    });

    it('starts again when another move is played meanwhile', async () => {
      const { user } = await start();
      await play(user, 'd4');
      expect(await screen.findByText(/later ones are read again/)).toBeInTheDocument();
      findGame.mockResolvedValueOnce(gameOf('d4', 'Nf6', 'c4'));
      await play(user, 'Nf6');
      expect(await screen.findByRole('button', { name: /^c4 60%\s*\?/ })).toBeInTheDocument();
      expect(findGame.mock.lastCall?.[0].known).toEqual(['d4', 'Nf6']);
      expect(screen.queryByText(/later ones are read again/)).not.toBeInTheDocument();
    });

    it('keeps an earlier change when a later one is undone while still reading', async () => {
      const { user, store } = await start();
      findGame.mockResolvedValueOnce(gameOf('d4', 'd5', 'c4'));
      await play(user, 'd4');
      await screen.findByRole('button', { name: /^c4 60%\s*\?/ });
      await play(user, 'Nf6');
      await screen.findByText(/later ones are read again/);
      await user.click(screen.getByRole('button', { name: 'Undo' }));
      expect(screen.getByRole('button', { name: /^d5 \d/ })).toBeInTheDocument();
      expect((await scanIn(store))?.decisions.known).toEqual(['d4']);
    });

    it('offers to try again after a failure', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const { user } = await start();
      findGame.mockRejectedValueOnce(new Error('no'));
      await play(user, 'd4');
      expect(await screen.findByRole('alert')).toHaveTextContent('no');
      findGame.mockResolvedValueOnce(gameOf('d4', 'd5', 'c4'));
      await user.click(screen.getByRole('button', { name: 'Try again' }));
      expect(await screen.findByRole('button', { name: /^d5/ })).toBeInTheDocument();
    });
  });

  describe('when the grid of a game on the board changes', () => {
    const other = { ...FOUND, moves: FOUND.moves.map((move, i) => (i === 0 ? { ...move, san: 'd4' } : move)) };

    async function openPhotoAgain() {
      findGame.mockResolvedValueOnce(FOUND);
      FakeWorker.answer = (request) =>
        request.type === 'open'
          ? opened(request.id, reading())
          : { id: request.id, type: 'adjusted', reading: reading() };
      const user = await scanToBoard();
      await user.click(screen.getByRole('link', { name: 'Scan' }));
      await user.click(await screen.findByRole('button', { name: 'Adjust grid' }));
      return user;
    }
    async function moveCorner(user: ReturnType<typeof userEvent.setup>) {
      screen.getByRole('button', { name: /^Top left corner/ }).focus();
      await user.keyboard('{ArrowRight}');
    }

    it('puts the last reading on the board, even if an older one ends in between', async () => {
      const user = await openPhotoAgain();
      let finishOlder: (found: FoundGame) => void = () => undefined;
      findGame.mockReturnValueOnce(new Promise((resolve) => (finishOlder = resolve)));
      await moveCorner(user);
      await vi.waitFor(() => expect(findGame).toHaveBeenCalledTimes(2));

      findGame.mockResolvedValueOnce(other);
      // The older search ends while the worker is still cutting out the new cells.
      fireEvent.keyDown(screen.getByRole('button', { name: /^Top left corner/ }), { key: 'ArrowRight' });
      finishOlder(FOUND);
      await vi.waitFor(() => expect(findGame).toHaveBeenCalledTimes(3));
      await user.click(await screen.findByRole('button', { name: 'Next: check the moves' }));
      expect(screen.getByRole('button', { name: /^d4/ })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^e4/ })).not.toBeInTheDocument();
    });

    it('keeps the old moves on the board until the new ones are there', async () => {
      const user = await openPhotoAgain();
      let finish: (found: FoundGame) => void = () => undefined;
      findGame.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
      await moveCorner(user);
      await vi.waitFor(() => expect(findGame).toHaveBeenCalledTimes(2));
      await user.click(screen.getByRole('link', { name: 'Board' }));
      expect(screen.getByRole('progressbar')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /^e4/ })).toBeInTheDocument();

      finish(other);
      expect(await screen.findByRole('button', { name: /^d4/ })).toBeInTheDocument();
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    });
  });

  describe('the names of the players', () => {
    const withNames = () => {
      FakeWorker.answer = ({ id }) => opened(id, { ...reading(), names: { white: image, black: image } });
      findGame.mockResolvedValue(FOUND);
    };
    const nameOf = (color: string) => screen.getByRole('combobox', { name: `${color}'s name` });

    it('are read from the photo, and can be confirmed or changed', async () => {
      withNames();
      vi.mocked(readNames).mockResolvedValue({ white: 'Anna', black: 'Bbo' });
      const store = memoryStore();
      const user = await scan(store);
      await user.click(await screen.findByRole('button', { name: 'Anna is right' }));
      expect(screen.queryByRole('button', { name: 'Anna is right' })).not.toBeInTheDocument();
      await user.clear(nameOf('Black'));
      await user.type(nameOf('Black'), 'Bob');
      expect(screen.queryByRole('button', { name: 'Bob is right' })).not.toBeInTheDocument();

      // The same names where the sheet is sent, in the saved game and in the PGN.
      await user.click(screen.getByRole('link', { name: /^(Send|Save)/ }));
      expect(await screen.findByRole('img', { name: "White's name on the sheet" })).toBeInTheDocument();
      expect(nameOf('Black')).toHaveValue('Bob');
      expect((await store.games())[0]?.game.tags).toMatchObject({ White: 'Anna', Black: 'Bob' });
      await user.click(screen.getByRole('link', { name: 'PGN' }));
      expect(screen.getByLabelText('PGN preview')).toHaveTextContent('[White "Anna"]');
      expect(readNames).toHaveBeenCalledTimes(1);
    });

    it('do not replace what someone typed meanwhile, and names of earlier games help', async () => {
      withNames();
      let finish: (names: { white: string; black: string }) => void = () => undefined;
      vi.mocked(readNames).mockReturnValue(new Promise((resolve) => (finish = resolve)));
      const store = memoryStore();
      const user = await scanToBoard(store);
      await user.type(nameOf('White'), 'Carla');
      finish({ white: 'Anna', black: 'Bob' });
      await screen.findByRole('button', { name: 'Bob is right' });
      expect(nameOf('White')).toHaveValue('Carla');

      await user.click(screen.getByRole('link', { name: 'Scan' }));
      await user.click(await screen.findByRole('button', { name: 'New scan' }));
      await user.upload(await screen.findByLabelText('Score sheet photo'), photo('b.jpg'));
      await vi.waitFor(() => expect(readNames).toHaveBeenCalledTimes(2));
      // Bob was only a guess.
      expect(vi.mocked(readNames).mock.lastCall?.[0].known).toEqual(['Carla']);
    });

    it('are typed beside the handwriting if the app has no name reader', async () => {
      withNames();
      nameReader.isThere = false;
      vi.mocked(readNames).mockClear();
      const user = await scanToBoard();
      await user.type(nameOf('White'), 'Carla');
      await user.click(screen.getByRole('link', { name: /^(Send|Save)/ }));
      expect(await screen.findByRole('img', { name: "White's name on the sheet" })).toBeInTheDocument();
      expect(nameOf('White')).toHaveValue('Carla');
      expect(screen.getByText(/Type or correct the names here/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Read/ })).not.toBeInTheDocument();
      expect(readNames).not.toHaveBeenCalled();
    });

    it('can be typed if they cannot be read', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      withNames();
      vi.mocked(readNames).mockRejectedValue(new Error('offline'));
      const user = await scanToBoard();
      await user.click(screen.getByRole('link', { name: /^(Send|Save)/ }));
      expect(await screen.findByText(/names could not be read/)).toBeInTheDocument();
      expect(nameOf('White')).toHaveValue('');
    });
  });

  describe('when another game is opened', () => {
    const go = (user: ReturnType<typeof userEvent.setup>, name: string) =>
      user.click(screen.getByRole('link', { name }));

    it('shows the photo of the game on the board, and of no other', async () => {
      findGame.mockResolvedValue(FOUND);
      const user = await scanToBoard();

      await go(user, 'Games');
      await user.click(screen.getByRole('button', { name: 'The Opera Game' }));
      await go(user, 'Scan');
      expect(await screen.findByText(/the game on the board, has no photo/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Next: check the moves' })).not.toBeInTheDocument();

      // Its own photo is still there.
      await go(user, 'Games');
      await user.click(screen.getByRole('button', { name: 'White v Black' }));
      await go(user, 'Scan');
      expect(await screen.findByRole('button', { name: 'Next: check the moves' })).toBeInTheDocument();
    });

    it('makes a new game of a new photo, and keeps both', async () => {
      findGame.mockResolvedValue(FOUND);
      const store = memoryStore();
      const user = await scanToBoard(store);
      await go(user, 'Scan');
      await user.click(await screen.findByRole('button', { name: 'New scan' }));
      await go(user, 'Board');
      expect(screen.queryByRole('button', { name: /^e4/ })).not.toBeInTheDocument();
      await go(user, 'Scan');
      await user.upload(await screen.findByLabelText('Score sheet photo'), photo('b.jpg'));
      await screen.findByRole('button', { name: 'Nf3 is right' });
      const games = await store.games();
      expect(games).toHaveLength(2);
      for (const { id } of games) expect((await store.scan(id))?.sheets).toHaveLength(1);
    });

    it('keeps a photo whose moves were not read yet', async () => {
      const store = memoryStore();
      const user = await scan(store);
      await screen.findByRole('button', { name: 'New scan' });
      await go(user, 'Board');
      expect(await screen.findByRole('progressbar')).toBeInTheDocument();
      expect(await store.games()).toHaveLength(1);
    });
  });

  it('adds the other sheet, and continues with both after leaving', async () => {
    const store = memoryStore();
    const user = await scan(store);
    await user.upload(await screen.findByLabelText("Photo of the other player's sheet"), photo('b.jpg'));
    expect(await screen.findByRole('button', { name: 'Sheet 2' })).toHaveAttribute('aria-pressed', 'true');
    expect((await scanIn(store))?.sheets).toHaveLength(2);

    await user.click(screen.getByRole('link', { name: 'Games' }));
    await user.click(screen.getByRole('link', { name: 'Scan' }));
    expect(await screen.findByRole('button', { name: 'Sheet 2' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Remove this sheet' }));
    expect(screen.queryByRole('button', { name: 'Sheet 2' })).not.toBeInTheDocument();
    expect((await scanIn(store))?.sheets).toHaveLength(1);
  });

  it('opens a photo again before changing its grid, if another came after it', async () => {
    FakeWorker.answer = (request) =>
      request.type === 'open'
        ? opened(request.id, reading())
        : { id: request.id, type: 'adjusted', reading: reading() };
    const user = await scan();
    await user.upload(await screen.findByLabelText("Photo of the other player's sheet"), photo('b.jpg'));
    await user.click(await screen.findByRole('button', { name: 'Sheet 1' }));
    await user.click(screen.getByRole('button', { name: 'Adjust grid' }));
    screen.getByRole('button', { name: /^Top left corner/ }).focus();
    await user.keyboard('{ArrowRight}');
    await vi.waitFor(() =>
      expect(FakeWorker.requests.map(({ type }) => type)).toEqual(['open', 'open', 'open', 'adjust']),
    );
  });

  it('shows the grid only if asked, and always while it is adjusted', async () => {
    await scan().then(async (user) => {
      const box = await screen.findByRole('checkbox', { name: 'Show grid' });
      const lines = () => document.querySelectorAll('svg[viewBox="0 0 1 1"] > *').length;
      expect(box).not.toBeChecked();
      expect(lines()).toBe(0);
      await user.click(box);
      expect(lines()).toBeGreaterThan(0);
      await user.click(box);
      await user.click(screen.getByRole('button', { name: 'Adjust grid' }));
      expect(box).toBeChecked();
      expect(lines()).toBeGreaterThan(0);
    });
  });

  it('can leave out the handwriting on the board, and remembers that', async () => {
    findGame.mockResolvedValue(FOUND);
    const user = await scanToBoard();
    const crops = () => document.querySelectorAll('table canvas').length;
    expect(crops()).toBe(3);
    await user.click(screen.getByRole('checkbox', { name: 'Show handwriting' }));
    expect(crops()).toBe(0);
    await user.click(screen.getByRole('link', { name: 'Scan' }));
    await user.click(screen.getByRole('link', { name: 'Board' }));
    expect(crops()).toBe(0);
  });

  it('shows the way from photo to sending', async () => {
    findGame.mockResolvedValue(FOUND);
    const user = await scan();
    await user.click(await screen.findByRole('button', { name: 'Nf3 is right' }));
    expect(screen.getByRole('link', { name: /^Check moves/ })).toHaveTextContent('All checked');
    await user.click(screen.getByRole('button', { name: /^Next: (send|save) the sheet$/ }));
    expect(screen.getByRole('link', { name: /^(Send|Save)/ })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByText('Did the app read it well?')).toBeInTheDocument();
  });

  it('starts over only after asking', async () => {
    const store = memoryStore();
    const user = await scan(store);
    await user.click(await screen.findByRole('button', { name: 'New scan' }));
    await user.click(screen.getByRole('button', { name: 'Remove them' }));
    expect(await screen.findByLabelText('Score sheet photo')).toBeInTheDocument();
    expect(await store.games()).toEqual([]);
  });

  it('lists the written moves, and blank rows on request', async () => {
    const user = await scan();
    expect(await screen.findByText('Writing found up to move 3')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '3 black' })).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: '4 white, blank' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('checkbox', { name: 'Show blank rows' }));
    expect(screen.getByRole('img', { name: '60 white, blank' })).toBeInTheDocument();
  });

  it('starts adjusting when no grid was found, and sends the moved corner', async () => {
    FakeWorker.answer = (request) =>
      request.type === 'open'
        ? opened(request.id, reading({ detected: false }))
        : { id: request.id, type: 'adjusted', reading: reading() };
    const user = await scan();
    expect(await screen.findByRole('alert')).toHaveTextContent('No score sheet grid was found');

    await user.click(screen.getByRole('button', { name: '21–40' }));
    screen.getByRole('button', { name: /^Top left corner/ }).focus();
    await user.keyboard('{ArrowRight}');
    await vi.waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());

    const request = FakeWorker.requests.at(-1);
    if (request?.type !== 'adjust') throw new Error('no adjustment was sent');
    const [first, second] = defaultQuads(FORMS[0], 1, 1);
    // The corners stand around the moves: right of the numbers, and below the header.
    const [topLeft, topRight, , bottomLeft] = second ?? [];
    if (!first || !topLeft || !topRight || !bottomLeft) throw new Error('no corners');
    expect(request.corners[0]?.[1].x).toBeCloseTo(first[1].x);
    expect(request.corners[1]?.[0].x).toBeCloseTo(topLeft.x + (topRight.x - topLeft.x) * 0.12 + 0.002);
    expect(request.corners[1]?.[0].y).toBeCloseTo(topLeft.y + (bottomLeft.y - topLeft.y) / 21);
  });

  it('looks again when another form is chosen', async () => {
    FakeWorker.answer = (request) =>
      request.type === 'useForm'
        ? { id: request.id, type: 'adjusted', reading: reading({ form: formOf(request.form) }) }
        : opened(request.id, reading());
    const user = await scan();
    await user.click(await screen.findByRole('button', { name: 'Adjust grid' }));
    await user.click(screen.getByRole('button', { name: '41–60' }));
    await user.selectOptions(screen.getByLabelText('Find'), '2 blocks of 27');

    // The third block is gone, so the last remaining one is selected.
    expect(await screen.findByRole('button', { name: '28–54' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: '41–60' })).not.toBeInTheDocument();
  });

  it('takes any number of blocks, and one number of rows for all', async () => {
    FakeWorker.answer = (request) =>
      request.type === 'adjust'
        ? { id: request.id, type: 'adjusted', reading: reading({ form: formOf(request.form) }) }
        : opened(request.id, reading({ detected: false }));
    const user = await scan();
    await user.click(await screen.findByRole('button', { name: '41–60' }));
    await user.click(screen.getByRole('button', { name: 'Remove this block' }));
    await vi.waitFor(() => expect(screen.queryByRole('button', { name: '41–60' })).not.toBeInTheDocument());

    await user.selectOptions(screen.getByLabelText('Rows in each block'), '30');
    expect(await screen.findByRole('button', { name: '31–60' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'Add a block' }));
    expect(await screen.findByRole('button', { name: '61–90' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('does not leave for the board while someone adjusts the grid', async () => {
    let finish: (found: typeof FOUND) => void = () => undefined;
    findGame.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const user = await scan();
    await user.click(await screen.findByRole('button', { name: 'Adjust grid' }));
    await vi.waitFor(() => expect(findGame).toHaveBeenCalled());
    finish(FOUND);
    expect(await screen.findByText(/^3 moves read. 1 needs a check/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Done adjusting' })).toBeInTheDocument();
  });

  it('lets people send a sheet that it could not read', async () => {
    FakeWorker.answer = ({ id }) => opened(id, reading({ detected: false }));
    const user = await scan();
    await user.click(await screen.findByRole('button', { name: 'Send it as it is' }));
    expect(screen.getByRole('radio', { name: /every move with the sheet/ })).toBeDisabled();
    expect(screen.getByRole('radio', { name: /I gave up/ })).toBeChecked();
    expect(screen.getByAltText(/the part that will be sent/)).toBeInTheDocument();
  });

  it('leads from the board to sending the sheet, also while moves are in doubt', async () => {
    findGame.mockResolvedValue(FOUND);
    const user = await scanToBoard();
    await user.click(screen.getByRole('button', { name: /^Skip to/ }));
    expect(await screen.findByText(/^1 move still needs a check/)).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /every move with the sheet/ })).toBeEnabled();
  });

  it('names the moves to check when part of the grid was hard to see', async () => {
    FakeWorker.answer = ({ id }) => {
      const result = reading();
      const blocks = result.blocks.map((block, i) => (i === 1 ? { ...block, found: 0.4 } : block));
      return opened(id, { ...result, blocks });
    };
    await scan();
    expect(await screen.findByText(/Check moves 21–40/)).toBeInTheDocument();
  });

  it('shows why a photo failed, and ends the worker on leaving', async () => {
    FakeWorker.answer = ({ id }) => ({ id, type: 'failed', error: 'Not a picture.' });
    const user = await scan();
    expect(await screen.findByRole('alert')).toHaveTextContent('Not a picture.');
    expect(FakeWorker.running).toBe(1);

    await user.click(screen.getByRole('link', { name: 'Games' }));
    expect(FakeWorker.running).toBe(0);
  });
});
