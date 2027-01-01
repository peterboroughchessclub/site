import { useEffect, useState, useSyncExternalStore } from 'react';
import type { League, NewsItem, Ratings } from '../core/types';

const SERVICE = import.meta.env.VITE_SERVICE;

/** Its message can be shown. The status is 0 if there was no answer. */
export class AskError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Asks the club's service. */
export async function ask<T>(path: string, options: { method?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${SERVICE}${path}`, {
      method: options.method ?? 'GET',
      ...(options.headers && { headers: options.headers }),
      ...(options.body !== undefined && { body: JSON.stringify(options.body) }),
    });
  } catch {
    throw new AskError('The club’s data cannot be reached. Are you online?', 0);
  }
  const answer: unknown = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    const message = (answer as { message?: string } | null)?.message;
    throw new AskError(message ?? 'Something went wrong with the club’s data.', response.status);
  }
  return answer as T;
}

export interface Loaded<T> {
  data: T | null;
  error: string | null;
}

const FRESH_MINUTES = 5;
const WAITING: Loaded<never> = { data: null, error: null };

/** One answer of the service that several pages share. Kept while the visitor moves between pages. */
class Source<T> {
  readonly #path: string;
  readonly #listeners = new Set<() => void>();
  #state: Loaded<T> = WAITING;
  #askedAt = -Infinity;
  #number = 0;

  constructor(path: string) {
    this.#path = path;
  }

  readonly get = () => this.#state;
  readonly subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** Asks again only if the answer is old. Until the new one is there, the old one stays. */
  readonly refresh = async (isForced = false): Promise<void> => {
    if (!isForced && performance.now() - this.#askedAt < FRESH_MINUTES * 60_000) return;
    const number = ++this.#number;
    this.#askedAt = performance.now();
    if (this.#state.error) this.#set(WAITING);
    try {
      const data = await ask<T>(this.#path);
      // An answer that was asked for before an edit must not replace the one from after it.
      if (number === this.#number) this.#set({ data, error: null });
    } catch (error) {
      this.#askedAt = -Infinity;
      // Something a little old is better than nothing.
      if (!this.#state.data) this.#set({ data: null, error: messageOf(error) });
    }
  };

  #set(state: Loaded<T>) {
    this.#state = state;
    for (const listener of this.#listeners) listener();
  }
}

export const leagueSource = new Source<League>('/league');
export const ratingsSource = new Source<Ratings>('/ratings');
export const newsSource = new Source<NewsItem[]>('/news');

export function useSource<T>(source: Source<T>): Loaded<T> & { retry: () => void } {
  // Finished pages are made without data, so the first picture in the browser must be without it too.
  const state = useSyncExternalStore(source.subscribe, source.get, () => WAITING as Loaded<T>);
  useEffect(() => { void source.refresh(); }, [source]);
  return { ...state, retry: () => { void source.refresh(true); } };
}

/** An answer that only one page needs. Shows what was there until `retry` has something newer. */
export function useAnswer<T>(get: (path: string) => Promise<T>, path: string): Loaded<T> & { retry: () => void } {
  const [state, setState] = useState<Loaded<T> & { path: string }>({ ...WAITING, path });
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let isHere = true;
    get(path).then(
      (data) => { if (isHere) setState({ data, error: null, path }); },
      (error: unknown) => { if (isHere) setState({ data: null, error: messageOf(error), path }); },
    );
    return () => { isHere = false; };
  }, [get, path, tries]);
  const retry = () => {
    setState((now) => ({ ...now, error: null }));
    setTries((now) => now + 1);
  };
  return { ...(state.path === path ? state : WAITING), retry };
}
