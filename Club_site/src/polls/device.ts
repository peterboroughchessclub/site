/**
 * What this browser remembers for voting: a made-up key, so that it can change its own votes later, and the name.
 * If a browser does not let websites remember anything, voting works all the same.
 */
const KEY = 'club.device';
const NAME = 'club.voter';
let madeUp: string | undefined;

export function deviceKey(): string {
  const stored = read(KEY);
  if (stored && /^[\da-f]{32}$/.test(stored)) return stored;
  madeUp ??= Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
  write(KEY, madeUp);
  return madeUp;
}

export const rememberedName = () => read(NAME) ?? '';
export const rememberName = (name: string) => { write(NAME, name); };

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Then it is forgotten when the page closes.
  }
}
