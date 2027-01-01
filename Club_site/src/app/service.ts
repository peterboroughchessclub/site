import { useEffect, useSyncExternalStore } from 'react';
import type { League, NewsItem, Ratings } from '../core/types';

const SERVICE = import.meta.env.VITE_SERVICE;

/** Asks the club's service. An error has a message that can be shown. */
export async function ask<T>(path: string, options: { method?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${SERVICE}${path}`, {
      method: options.method ?? 'GET',
      ...(options.headers && { headers: options.headers }),
      ...(options.body !== undefined && { body: JSON.stringify(options.body) }),
    });
  } catch {
    throw new Error('The club’s data cannot be reached. Are you online?');
  }
  const answer: unknown = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    const message = (answer as { message?: string } | null)?.message;
    throw new Error(message ?? 'Something went wrong with the club’s data.');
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

  constructor(path: string) {
    this.#path = path;
  }

  readonly get = () => this.#state;
  readonly subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** Asks again only if the answer is old. Until the new one is there, the old one stays. */
  readonly refresh = (isForced = false) => {
    if (!isForced && performance.now() - this.#askedAt < FRESH_MINUTES * 60_000) return;
    this.#askedAt = performance.now();
    if (this.#state.error) this.#set(WAITING);
    ask<T>(this.#path).then(
      (data) => { this.#set({ data, error: null }); },
      (error: unknown) => {
        this.#askedAt = -Infinity;
        // Something a little old is better than nothing.
        if (!this.#state.data) this.#set({ data: null, error: error instanceof Error ? error.message : String(error) });
      },
    );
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
  useEffect(() => { source.refresh(); }, [source]);
  return { ...state, retry: () => { source.refresh(true); } };
}
