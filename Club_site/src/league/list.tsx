import type { ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';

/** Filters, order and page are in the address, so that a list can be shared and the Back button works. */
export function useListAddress() {
  const [params, setParams] = useSearchParams();
  const change = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params);
    if (!('page' in changes)) next.delete('page');
    for (const [name, value] of Object.entries(changes)) {
      if (value) next.set(name, value);
      else next.delete(name);
    }
    return next;
  };
  return {
    get: (name: string) => params.get(name) ?? '',
    link: (changes: Record<string, string>) => `?${change(changes).toString()}`,
    /** Typing in a filter is not a step to go back to. */
    set: (changes: Record<string, string>) => { setParams(change(changes), { replace: true, preventScrollReset: true }); },
  };
}

export type ListAddress = ReturnType<typeof useListAddress>;
type Value = string | number | null;

/** In the order the visitor chose, or else as it is. What has no value comes last either way. */
export function sorted<T>(list: T[], address: ListAddress, columns: Record<string, (item: T) => Value>): T[] {
  const name = address.get('sort');
  const value = Object.hasOwn(columns, name) ? columns[name] : undefined;
  if (!value) return list;
  const direction = address.get('dir') === 'desc' ? -1 : 1;
  return list.toSorted((a, b) => {
    const [x, y] = [value(a), value(b)];
    if (x === null || y === null) return Number(x === null) - Number(y === null);
    return x === y ? 0 : x < y ? -direction : direction;
  });
}

export function SortHeader({ address, name, children, className }: { address: ListAddress; name: string; children: ReactNode; className?: string }) {
  const isSorted = address.get('sort') === name;
  const isDown = address.get('dir') === 'desc';
  return (
    <th className={className} aria-sort={isSorted ? (isDown ? 'descending' : 'ascending') : undefined}>
      <Link to={address.link({ sort: name, dir: isSorted && !isDown ? 'desc' : '' })} preventScrollReset replace>
        {children}{isSorted && <span aria-hidden="true">{isDown ? ' ↓' : ' ↑'}</span>}
      </Link>
    </th>
  );
}

const PAGE = 25;

export function pageOf<T>(list: T[], address: ListAddress) {
  const count = Math.max(1, Math.ceil(list.length / PAGE));
  const page = Math.min(count, Math.max(1, Math.trunc(Number(address.get('page'))) || 1));
  return { shown: list.slice((page - 1) * PAGE, page * PAGE), page, count };
}

export function Pages({ address, page, count }: { address: ListAddress; page: number; count: number }) {
  if (count < 2) return null;
  return (
    <nav className="pages" aria-label="Pages">
      {page > 1 && <Link className="button" to={address.link({ page: String(page - 1) })}>Previous</Link>}
      <span>Page {page} of {count}</span>
      {page < count && <Link className="button" to={address.link({ page: String(page + 1) })}>Next</Link>}
    </nav>
  );
}

export function Choice({ address, name, label, options }: { address: ListAddress; name: string; label: string; options: [value: string, text: string][] }) {
  return (
    <select aria-label={label} value={address.get(name)} onChange={(event) => { address.set({ [name]: event.target.value }); }}>
      {options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
    </select>
  );
}
