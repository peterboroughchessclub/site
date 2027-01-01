/**
 * Turns a password into a key, in the browser. The service gets only the key and stores only a salted hash of it.
 * The slow part has to be somewhere, or a stolen database could be guessed through; Cloudflare's free plan allows
 * a few milliseconds per request, which is too short for it.
 */
export const SHORTEST_PASSWORD = 10;
const ROUNDS = 600_000;

export async function passwordKey(userName: string, password: string): Promise<string> {
  const bytes = (text: string) => new TextEncoder().encode(text.normalize('NFKC'));
  const secret = await crypto.subtle.importKey('raw', bytes(password), 'PBKDF2', false, ['deriveBits']);
  // The name makes two people with one password get different keys.
  const salt = bytes(`peterboroughchessclub.org/${userName.trim().toLowerCase()}`);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ROUNDS }, secret, 256);
  return hex(bits);
}

export function hex(bytes: ArrayBuffer | Uint8Array<ArrayBuffer>): string {
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
