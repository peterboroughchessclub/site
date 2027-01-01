import { hex } from '../src/core/password';
import { notFound, Refusal, type Env, type Statement } from './database';
import { flag, matching, readFields, text } from './fields';

export interface User {
  id: number;
  name: string;
  isAdmin: 0 | 1;
}

const SESSION_DAYS = 30;
const key = matching(/^[\da-f]{64}$/, 'is not a key');

export async function signIn(env: Env, address: string, body: unknown, now: Date) {
  const { success } = await env.SIGN_INS.limit({ key: address });
  if (!success) throw new Refusal(429, 'Too many tries. Wait a minute.');
  const given = readFields({ name: text(60), key }, body, ['name', 'key']);
  const user = await env.DB.prepare('SELECT * FROM users WHERE name = ?')
    .bind(given['name'] ?? '')
    .first<User & { salt: string; keyHash: string }>();
  // One answer for both, so that nobody can find out who has an account.
  if (!user || (await hash(user.salt + String(given['key']))) !== user.keyHash) {
    throw new Refusal(401, 'The name or the password is wrong');
  }
  const token = random();
  const expires = new Date(now.getTime() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE expiresAt < ?').bind(now.toISOString()),
    env.DB.prepare('INSERT INTO sessions VALUES (?, ?, ?)').bind(await hash(token), user.id, expires.toISOString()),
  ]);
  return { token, user: { id: user.id, name: user.name, isAdmin: user.isAdmin } };
}

/** Whoever the request is from, or null. */
export async function userOf(request: Request, env: Env, now: Date): Promise<User | null> {
  const token = tokenOf(request);
  if (!token) return null;
  return env.DB.prepare(
    `SELECT users.id, users.name, users.isAdmin FROM sessions JOIN users ON users.id = sessions.user
     WHERE tokenHash = ? AND expiresAt > ?`,
  )
    .bind(await hash(token), now.toISOString())
    .first<User>();
}

export async function signOut(request: Request, env: Env): Promise<void> {
  await env.DB.prepare('DELETE FROM sessions WHERE tokenHash = ?').bind(await hash(tokenOf(request) ?? '')).run();
}

/** A new password ends every session, because it may be new because someone else knew the old one. */
export async function changeOwnPassword(env: Env, user: User, body: unknown): Promise<void> {
  const given = readFields({ oldKey: key, key }, body, ['oldKey', 'key']);
  const stored = await env.DB.prepare('SELECT salt, keyHash FROM users WHERE id = ?')
    .bind(user.id)
    .first<{ salt: string; keyHash: string }>();
  if (!stored || (await hash(stored.salt + String(given['oldKey']))) !== stored.keyHash) {
    throw new Refusal(403, 'The old password is wrong');
  }
  await env.DB.batch(await setKey(env, user.id, String(given['key'])));
}

export async function listUsers(env: Env): Promise<User[]> {
  return (await env.DB.prepare('SELECT id, name, isAdmin FROM users ORDER BY name').all<User>()).results;
}

export async function addUser(env: Env, body: unknown): Promise<{ id: number }> {
  const given = readFields({ name: text(60, { needed: true }), key, isAdmin: flag }, body, ['name', 'key']);
  const salt = random();
  const added = await env.DB.prepare('INSERT INTO users (name, salt, keyHash, isAdmin) VALUES (?, ?, ?, ?)')
    .bind(given['name'] ?? '', salt, await hash(salt + String(given['key'])), given['isAdmin'] ?? 0)
    .run();
  return { id: added.meta.last_row_id };
}

export async function resetPassword(env: Env, id: number, body: unknown): Promise<void> {
  const given = readFields({ key }, body, ['key']);
  const [updated] = await env.DB.batch(await setKey(env, id, String(given['key'])));
  if (!updated?.meta.changes) throw notFound();
}

export async function deleteUser(env: Env, id: number, by: User): Promise<void> {
  // So there is always an administrator left.
  if (id === by.id) throw new Refusal(409, 'You cannot delete your own account');
  const { meta } = await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(id).run();
  if (!meta.changes) throw notFound();
}

async function setKey(env: Env, user: number, newKey: string): Promise<Statement[]> {
  const salt = random();
  return [
    env.DB.prepare('UPDATE users SET salt = ?, keyHash = ? WHERE id = ?').bind(salt, await hash(salt + newKey), user),
    env.DB.prepare('DELETE FROM sessions WHERE user = ?').bind(user),
  ];
}

function tokenOf(request: Request): string | null {
  return /^Bearer ([\da-f]{64})$/.exec(request.headers.get('Authorization') ?? '')?.[1] ?? null;
}

export function random(bytes = 32): string {
  return hex(crypto.getRandomValues(new Uint8Array(bytes)));
}

export async function hash(value: string): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
}
