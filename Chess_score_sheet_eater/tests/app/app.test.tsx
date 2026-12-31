// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/app/App';
import { memoryStore, type SavedGame, type Store } from '../../src/services/storage';

// These drive the whole app the way a person would: by visible labels, not by
// component internals. Dragging pieces needs real layout, so it is checked in a browser.
function renderApp(path: string, store: Store = memoryStore(), games: SavedGame[] = []) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <App store={store} games={games} />
    </MemoryRouter>,
  );
  return userEvent.setup();
}

type User = ReturnType<typeof userEvent.setup>;

async function typeMoves(user: User, ...moves: string[]) {
  for (const move of moves) await user.type(screen.getByLabelText('Type a move'), `${move}{Enter}`);
}

const moveTable = () => within(screen.getByRole('table'));

describe('board screen', () => {
  it('plays typed moves and lists them', async () => {
    const user = renderApp('/board');
    await typeMoves(user, 'e4', 'e5');

    expect(moveTable().getByRole('button', { name: 'e4' })).toBeInTheDocument();
    expect(moveTable().getByRole('button', { name: 'e5' })).toHaveAttribute('aria-current', 'step');
    expect(screen.getByText('White to move')).toBeInTheDocument();
  });

  it('explains an illegal move and keeps the text for correction', async () => {
    const user = renderApp('/board');
    await typeMoves(user, 'e5');

    expect(screen.getByRole('alert')).toHaveTextContent('e5 is not a legal move here.');
    expect(screen.getByLabelText('Type a move')).toHaveValue('e5');
  });

  it('steps through the game with buttons and arrow keys', async () => {
    const user = renderApp('/board');
    await typeMoves(user, 'e4', 'e5');

    await user.click(screen.getByRole('button', { name: 'First position' }));
    expect(screen.getByRole('button', { name: 'Previous move' })).toBeDisabled();
    await user.keyboard('{ArrowRight}');
    expect(moveTable().getByRole('button', { name: 'e4' })).toHaveAttribute('aria-current', 'step');
  });

  it('offers to undo a move that replaced later ones', async () => {
    const user = renderApp('/board');
    await typeMoves(user, 'e4', 'e5');
    await user.click(moveTable().getByRole('button', { name: 'e4' }));
    await typeMoves(user, 'c5');
    expect(moveTable().queryByRole('button', { name: 'e5' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(moveTable().getByRole('button', { name: 'e5' })).toBeInTheDocument();
  });
});

describe('engine panel', () => {
  /** Stands in for the worker: completes the handshake and answers every search at once. */
  class FakeWorker {
    static running = 0;
    onmessage: ((event: { data: string }) => void) | null = null;
    onerror: ((event: { message: string }) => void) | null = null;
    constructor() {
      FakeWorker.running += 1;
    }
    postMessage(command: string) {
      const replies: Record<string, string[]> = {
        uci: ['uciok'],
        isready: ['readyok'],
        go: ['info depth 14 multipv 1 score cp 31 nodes 9 time 1 pv e2e4 e7e5', 'bestmove e2e4'],
      };
      for (const data of replies[command.split(' ')[0] ?? ''] ?? []) {
        setTimeout(() => this.onmessage?.({ data }), 0);
      }
    }
    terminate() {
      FakeWorker.running -= 1;
    }
  }

  beforeEach(() => {
    localStorage.clear();
    FakeWorker.running = 0;
    vi.stubGlobal('Worker', FakeWorker);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows the evaluation, and ends the worker when leaving the board', async () => {
    const user = renderApp('/board');
    await user.selectOptions(await turnOnEngine(user), '1');

    expect(await screen.findByText('1. e4 e5')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Evaluation +0.31' })).toBeInTheDocument();
    expect(FakeWorker.running).toBe(1);

    await user.click(screen.getByRole('link', { name: 'Games' }));
    expect(FakeWorker.running).toBe(0);
  });

  it('explains a failed load and can try again', async () => {
    let broken = true;
    vi.stubGlobal(
      'Worker',
      class extends FakeWorker {
        override postMessage(command: string) {
          if (broken) setTimeout(() => this.onerror?.({ message: 'HTTP 404' }), 0);
          else super.postMessage(command);
        }
      },
    );
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const user = renderApp('/board');
    await turnOnEngine(user);
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be loaded');

    broken = false;
    await user.selectOptions(screen.getByLabelText('Number of lines'), '1');
    expect(await screen.findByText('1. e4 e5')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  async function turnOnEngine(user: User) {
    await user.click(screen.getByRole('checkbox', { name: 'Stockfish' }));
    return screen.getByLabelText('Number of lines');
  }
});

describe('PGN screen', () => {
  it('imports pasted text and shows it on the board after navigating', async () => {
    const user = renderApp('/pgn');
    await user.type(screen.getByLabelText('Or paste PGN text'), '1. d4 d5 2. c4');
    await user.click(screen.getByRole('button', { name: 'Import' }));
    expect(screen.getByText(/Imported 3 moves/)).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Open the board' }));
    expect(moveTable().getByRole('button', { name: 'c4' })).toBeInTheDocument();
  });

  it('reports unreadable text', async () => {
    const user = renderApp('/pgn');
    await user.type(screen.getByLabelText('Or paste PGN text'), '1. e4 e5 2. Ke4');
    await user.click(screen.getByRole('button', { name: 'Import' }));
    expect(screen.getByRole('alert')).toHaveTextContent('could not be read');
  });

  it('puts edited player names in the export', async () => {
    const user = renderApp('/pgn');
    await user.type(screen.getByLabelText('White'), 'Ann');
    expect(screen.getByLabelText('PGN preview')).toHaveTextContent('[White "Ann"]');
  });

  it('has the competition and date, which can be taken out again', async () => {
    const user = renderApp('/pgn');
    await user.type(screen.getByLabelText('Competition'), 'Club cup');
    fireEvent.change(screen.getByLabelText('Date played'), { target: { value: '2026-12-05' } });
    expect(screen.getByLabelText('PGN preview')).toHaveTextContent('[Event "Club cup"]');
    expect(screen.getByLabelText('PGN preview')).toHaveTextContent('[Date "2026.12.05"]');
    fireEvent.change(screen.getByLabelText('Date played'), { target: { value: '' } });
    expect(screen.getByLabelText('PGN preview')).toHaveTextContent('[Date "????.??.??"]');
  });
});

describe('saved games', () => {
  const visit = (user: User, name: string) => user.click(screen.getByRole('link', { name }));

  it('saves what is played, and continues with it the next time', async () => {
    const store = memoryStore();
    const first = renderApp('/board', store);
    await typeMoves(first, 'e4', 'e5');
    await visit(first, 'PGN');
    await first.type(screen.getByLabelText('White'), 'Ann');
    await first.selectOptions(screen.getByLabelText('Result'), 'Draw');
    cleanup();

    const user = renderApp('/board', store, await store.games());
    expect(screen.getByDisplayValue('Ann')).toBeInTheDocument();
    expect(moveTable().getByRole('button', { name: 'e5' })).toHaveAttribute('aria-current', 'step');
    await visit(user, 'Games');
    expect(screen.getAllByRole('button', { name: 'Ann v Black' })).toHaveLength(1);
    expect((await store.games())[0]?.game.result).toBe('1/2-1/2');
  });

  it('starts another game without losing the first', async () => {
    const user = renderApp('/board');
    await typeMoves(user, 'e4');
    await visit(user, 'Games');
    await user.click(screen.getByRole('button', { name: 'New game' }));
    await typeMoves(user, 'd4', 'd5');
    await visit(user, 'Games');
    expect(screen.getAllByRole('button', { name: 'White v Black' })).toHaveLength(2);
  });

  it('does not save a famous game that was only looked at', async () => {
    const store = memoryStore();
    const user = renderApp('/', store);
    await user.click(screen.getByRole('button', { name: 'The Opera Game' }));
    await user.keyboard('{ArrowRight}');
    expect(await store.games()).toEqual([]);
  });

  it('deletes a game, and can bring it back', async () => {
    const store = memoryStore();
    const user = renderApp('/board', store);
    await typeMoves(user, 'e4');
    await visit(user, 'Games');
    await user.click(screen.getByRole('button', { name: 'Delete White v Black' }));
    expect(screen.queryByRole('button', { name: 'White v Black' })).not.toBeInTheDocument();
    expect(await store.games()).toEqual([]);

    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(screen.getByRole('button', { name: 'White v Black' })).toBeInTheDocument();
    expect(await store.games()).toHaveLength(1);
  });

  it('says so when the browser refuses to save', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const full = { ...memoryStore(), lasting: true, saveGame: () => Promise.reject(new Error('full')) };
    const user = renderApp('/board', full);
    await typeMoves(user, 'e4');
    await visit(user, 'Games');
    expect(await screen.findByRole('alert')).toHaveTextContent('cannot save games');
  });
});

describe('home screen', () => {
  it('opens a famous game', async () => {
    const user = renderApp('/');
    await user.click(screen.getByRole('button', { name: 'The Opera Game' }));
    expect(screen.getByDisplayValue('Paul Morphy')).toBeInTheDocument();
    expect(moveTable().getByRole('button', { name: 'Rd8#' })).toBeInTheDocument();
  });
});
