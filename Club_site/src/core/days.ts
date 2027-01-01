/** Days as `YYYY-MM-DD`. Counted in UTC, so that the clocks changing never moves a day. */
export function addDays(day: string, count: number): string {
  const date = new Date(`${day}T00:00Z`);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

export function isDay(text: unknown): text is string {
  if (typeof text !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(`${text}T00:00Z`);
  // JavaScript reads 31 February as 3 March.
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text);
}

/** Today at the club, wherever this runs. */
export function today(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', dateStyle: 'short' }).format(now);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Reads the ECF's `7 May 2026`, and `May 2026` as the first of the month. */
export function readDay(text: string): string | null {
  const [, day = '1', month = '', year = ''] = /^(?:(\d{1,2}) )?(\w{3}) (\d{4})$/.exec(text.trim()) ?? [];
  const number = MONTHS.indexOf(month) + 1;
  const found = `${year}-${String(number).padStart(2, '0')}-${day.padStart(2, '0')}`;
  return isDay(found) ? found : null;
}

/** `1 Jul 2026`, `1 July 2026` or `Jul 2026`. */
export function showDay(day: string, style: 'short' | 'long' | 'month' = 'short'): string {
  const [year = '', month = '', date = ''] = day.split('-');
  const name = MONTHS[Number(month) - 1] ?? '';
  if (style === 'month') return `${name} ${year}`;
  return `${String(Number(date))} ${style === 'long' ? (LONG[Number(month) - 1] ?? '') : name} ${year}`;
}

const LONG = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** From the first of the month three months ago. */
export function lastMonths(today: string): { from: string; to: string } {
  const date = new Date(`${today.slice(0, 7)}-01T00:00Z`);
  date.setUTCMonth(date.getUTCMonth() - 3);
  return { from: date.toISOString().slice(0, 10), to: today };
}
