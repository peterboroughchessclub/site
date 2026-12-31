/**
 * What the app keeps on the device: the games, and the scan each was read from, if any.
 *
 * It uses IndexedDB, the browser's own database. Unlike localStorage it does not block the
 * page, and it can hold photos. Its interface is from before Promises, so `settled` turns
 * each request into one.
 */
import type { Game } from '../core/chess/game';
import type { PlayerColor } from '../core/chess/session';
import type { Notation } from '../core/recognition/notation';
import type { CastlingSan } from '../core/recognition/reading';
import type { FormChoice, Quad } from '../core/scoresheet/layout';
import type { FoundGame } from './reconstruction/messages';

export interface SavedGame {
  readonly id: string;
  /** When it was last used, in milliseconds since 1970. */
  readonly savedAt: number;
  readonly game: Game;
  readonly ply: number;
  /** See `Session`. Missing in games saved by earlier versions. */
  readonly doubts?: readonly number[];
  readonly isCut?: boolean;
  readonly guesses?: readonly PlayerColor[];
}

export interface SavedSheet {
  readonly photo: Blob;
  /** Where the user put the grid, or null if it was left as found. */
  readonly grid: { readonly form: FormChoice; readonly corners: readonly Quad[] } | null;
}

/** A cell in which the user recognised castling. */
export interface Castling {
  readonly sheet: number;
  readonly cell: number;
  readonly san: CastlingSan;
}

/** The user's decisions about the moves. */
export interface Decisions {
  /** Whether the game that was found has been put on the board. */
  readonly delivered: boolean;
  /** The confirmed moves, from the first one on. */
  readonly known: readonly string[];
  /** For each sheet; null means: find out. */
  readonly notations: readonly (Notation | null)[];
  /** For each sheet the first cell after the end of the game, if the user pointed it out. */
  readonly ends: readonly (number | null)[];
  /** Missing in scans saved by earlier versions. */
  readonly castling?: readonly Castling[] | undefined;
  /** The game as the app first read it, before anyone corrected anything. Missing in older scans. */
  readonly first?: readonly string[] | undefined;
  /** The moves that the user replaced, counted from 0. */
  readonly corrected?: readonly number[] | undefined;
}

/**
 * The photos, the decisions and the game that was found, but not the cells or the scores: those are far larger,
 * and quickly made again.
 */
export interface SavedScan {
  /** The game it becomes, so that opening it twice does not make two. */
  readonly gameId: string;
  readonly sheets: readonly SavedSheet[];
  readonly decisions: Decisions;
  /** The game as it was read, once it is on the board. Missing in scans saved by earlier versions. */
  readonly found?: FoundGame;
}

export interface Store {
  /** False if everything is lost when the page closes. */
  readonly lasting: boolean;
  /** Most recently used first. */
  games(): Promise<SavedGame[]>;
  saveGame(game: SavedGame): Promise<void>;
  deleteGame(id: string): Promise<void>;
  /** The photos of one game, or null if it has none. */
  scan(gameId: string): Promise<SavedScan | null>;
  saveScan(scan: SavedScan): Promise<void>;
  deleteScan(gameId: string): Promise<void>;
  /**
   * Removes the photos of deleted games. This waits until the app starts again, because a
   * deletion can be undone until then.
   */
  deleteOtherScans(gameIds: readonly string[]): Promise<void>;
}

const NAME = 'scoresheet';
/** Raise this to change the stores below, and convert older data in `onupgradeneeded`. */
const VERSION = 1;
const GAMES = 'games';
const SCANS = 'scans';
/** Earlier versions kept only one scan, under this key. Now the key is the id of its game. */
const ONLY_SCAN = 'current';

/** Some browsers have no IndexedDB in private windows. The app then works without it. */
export async function openStore(): Promise<Store> {
  try {
    const database = await openDatabase();
    await convertOnlyScan(database);
    return databaseStore(database);
  } catch (error) {
    console.warn('Nothing can be saved in this browser:', error);
    return memoryStore();
  }
}

function openDatabase(): Promise<IDBDatabase> {
  const request = indexedDB.open(NAME, VERSION);
  request.onupgradeneeded = () => {
    request.result.createObjectStore(GAMES, { keyPath: 'id' });
    request.result.createObjectStore(SCANS);
  };
  return settled(request);
}

async function convertOnlyScan(database: IDBDatabase): Promise<void> {
  const scans = database.transaction(SCANS, 'readwrite').objectStore(SCANS);
  const scan = (await settled(scans.get(ONLY_SCAN))) as SavedScan | undefined;
  if (!scan) return;
  scans.put(scan, scan.gameId);
  await settled(scans.delete(ONLY_SCAN));
}

function databaseStore(database: IDBDatabase): Store {
  // Returning the very same photos lets the scan screen recognise them, and skip the work.
  // Only those of the last game, so that the others do not fill the memory.
  let last: SavedScan | null = null;
  const store = (name: string, mode: IDBTransactionMode) =>
    database.transaction(name, mode).objectStore(name);
  return {
    lasting: true,
    games: async () => {
      const games = (await settled(store(GAMES, 'readonly').getAll())) as SavedGame[];
      return games.sort((a, b) => b.savedAt - a.savedAt);
    },
    saveGame: async (game) => void (await settled(store(GAMES, 'readwrite').put(game))),
    deleteGame: (id) => settled(store(GAMES, 'readwrite').delete(id)),
    scan: async (gameId) => {
      if (last?.gameId === gameId) return last;
      const found = (await settled(store(SCANS, 'readonly').get(gameId))) as SavedScan | undefined;
      // It may have been saved, or asked for twice, in the meantime.
      if (last?.gameId === gameId) return last;
      if (found) last = found;
      return found ?? null;
    },
    saveScan: async (scan) => {
      last = scan;
      await settled(store(SCANS, 'readwrite').put(scan, scan.gameId));
    },
    deleteScan: async (gameId) => {
      if (last?.gameId === gameId) last = null;
      await settled(store(SCANS, 'readwrite').delete(gameId));
    },
    deleteOtherScans: async (gameIds) => {
      const scans = store(SCANS, 'readwrite');
      for (const key of await settled(scans.getAllKeys())) {
        if (!gameIds.includes(String(key))) scans.delete(key);
      }
    },
  };
}

function settled<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('The browser database failed'));
  });
}

/** Keeps everything until the page closes. Also used by the tests. */
export function memoryStore(): Store {
  const games = new Map<string, SavedGame>();
  const scans = new Map<string, SavedScan>();
  return {
    lasting: false,
    games: () => Promise.resolve([...games.values()].sort((a, b) => b.savedAt - a.savedAt)),
    saveGame: (game) => Promise.resolve(void games.set(game.id, game)),
    deleteGame: (id) => Promise.resolve(void games.delete(id)),
    scan: (gameId) => Promise.resolve(scans.get(gameId) ?? null),
    saveScan: (scan) => Promise.resolve(void scans.set(scan.gameId, scan)),
    deleteScan: (gameId) => Promise.resolve(void scans.delete(gameId)),
    deleteOtherScans: (gameIds) => {
      for (const id of [...scans.keys()]) if (!gameIds.includes(id)) scans.delete(id);
      return Promise.resolve();
    },
  };
}
